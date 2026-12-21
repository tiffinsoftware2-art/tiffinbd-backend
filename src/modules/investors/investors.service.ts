import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { In, Repository } from 'typeorm';
import { Branch } from '../branches/entities/branch.entity';
import { Investor } from './entities/investor.entity';
import { InvestorOutlet } from './entities/investor-outlet.entity';

export interface InvestorPayload {
  sub: string;
  username: string;
  kind: 'investor';
}

const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const TOKEN_TTL = '12h';

@Injectable()
export class InvestorsService {
  // In-memory login throttle: key = username|ip.
  private readonly fails = new Map<string, { n: number; until: number }>();

  constructor(
    @InjectRepository(Investor) private readonly repo: Repository<Investor>,
    @InjectRepository(InvestorOutlet)
    private readonly outletRepo: Repository<InvestorOutlet>,
    @InjectRepository(Branch) private readonly branches: Repository<Branch>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  // Different key from staff tokens, so a staff token never opens the portal
  // and an investor token never opens a staff endpoint.
  private secret(): string {
    return `${this.config.get<string>('app.jwtSecret') ?? ''}::investor-portal`;
  }

  private rounds(): number {
    return this.config.get<number>('app.bcryptRounds') ?? 12;
  }

  private view(i: Investor, branchIds: string[] = []) {
    return {
      branch_ids: branchIds,
      id: i.id,
      name: i.name,
      username: i.username,
      is_active: i.is_active,
      last_login_at: i.last_login_at,
      created_at: i.created_at,
    };
  }

  // ---- admin side ----
  async list() {
    const rows = await this.repo.find({ order: { created_at: 'DESC' } });
    const links = await this.outletRepo.find();
    return rows.map((r) =>
      this.view(
        r,
        links.filter((l) => l.investor_id === r.id).map((l) => l.branch_id),
      ),
    );
  }

  // Outlets this investor may see (ids and names), for the portal.
  async outletsOf(investorId: string): Promise<{ id: string; name: string }[]> {
    const links = await this.outletRepo.find({
      where: { investor_id: investorId },
    });
    if (links.length === 0) return [];
    const rows = await this.branches.find({
      where: { id: In(links.map((l) => l.branch_id)) },
      order: { name: 'ASC' },
    });
    return rows.map((b) => ({ id: b.id, name: b.name }));
  }

  private async setOutlets(investorId: string, branchIds: string[]) {
    const ids = [...new Set(branchIds)];
    if (ids.length) {
      const found = await this.branches.count({ where: { id: In(ids) } });
      if (found !== ids.length)
        throw new BadRequestException('One of the chosen outlets does not exist.');
    }
    await this.outletRepo.delete({ investor_id: investorId });
    if (ids.length)
      await this.outletRepo.insert(
        ids.map((branch_id) => ({ investor_id: investorId, branch_id })),
      );
    return ids;
  }

  async create(dto: {
    name: string;
    username: string;
    password: string;
    branch_ids?: string[];
  }) {
    const username = dto.username.trim().toLowerCase();
    if (await this.repo.findOne({ where: { username } }))
      throw new ConflictException('That username is already taken.');
    const row = await this.repo.save(
      this.repo.create({
        name: dto.name.trim(),
        username,
        password_hash: await bcrypt.hash(dto.password, this.rounds()),
        is_active: true,
      }),
    );
    const ids = await this.setOutlets(row.id, dto.branch_ids ?? []);
    return this.view(row, ids);
  }

  async update(
    id: string,
    dto: {
      name?: string;
      is_active?: boolean;
      password?: string;
      branch_ids?: string[];
    },
  ) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Investor not found.');
    if (dto.name !== undefined) row.name = dto.name.trim();
    if (dto.is_active !== undefined) row.is_active = dto.is_active;
    if (dto.password)
      row.password_hash = await bcrypt.hash(dto.password, this.rounds());
    const saved = await this.repo.save(row);
    const ids =
      dto.branch_ids !== undefined
        ? await this.setOutlets(id, dto.branch_ids)
        : (await this.outletRepo.find({ where: { investor_id: id } })).map(
            (l) => l.branch_id,
          );
    return this.view(saved, ids);
  }

  // ---- investor side ----
  async login(username: string, password: string, ip: string) {
    const name = (username ?? '').trim().toLowerCase();
    const key = `${name}|${ip}`;
    const f = this.fails.get(key);
    if (f && f.until > Date.now() && f.n >= MAX_FAILS)
      throw new UnauthorizedException(
        'Too many failed attempts. Try again in 15 minutes.',
      );

    const row = await this.repo.findOne({ where: { username: name } });
    const ok =
      !!row &&
      row.is_active &&
      (await bcrypt.compare(password ?? '', row.password_hash));
    if (!ok) {
      const n = (f && f.until > Date.now() ? f.n : 0) + 1;
      this.fails.set(key, { n, until: Date.now() + LOCK_MS });
      throw new UnauthorizedException('Invalid username or password.');
    }
    this.fails.delete(key);
    row.last_login_at = new Date();
    await this.repo.save(row);
    const payload: InvestorPayload = {
      sub: row.id,
      username: row.username,
      kind: 'investor',
    };
    const token = await this.jwt.signAsync(payload, {
      secret: this.secret(),
      expiresIn: TOKEN_TTL,
    });
    return { token, investor: this.view(row) };
  }

  // Used by the guard: valid signature AND the investor is still active.
  async authenticate(token: string): Promise<Investor> {
    let p: InvestorPayload;
    try {
      p = await this.jwt.verifyAsync<InvestorPayload>(token, {
        secret: this.secret(),
      });
    } catch {
      throw new UnauthorizedException('Please sign in again.');
    }
    if (p.kind !== 'investor') throw new UnauthorizedException();
    const row = await this.repo.findOne({ where: { id: p.sub } });
    if (!row || !row.is_active) throw new UnauthorizedException();
    return row;
  }

  async changePassword(id: string, current: string, next: string) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException();
    if (!(await bcrypt.compare(current ?? '', row.password_hash)))
      throw new UnauthorizedException('Current password is wrong.');
    row.password_hash = await bcrypt.hash(next, this.rounds());
    await this.repo.save(row);
    return { ok: true };
  }
}
