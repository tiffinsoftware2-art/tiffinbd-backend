import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InvestorsService } from './investors.service';

// Guards the portal routes. They are @Public() to the staff guards, so this is
// the only check — Bearer token signed with the investor key.
@Injectable()
export class InvestorAuthGuard implements CanActivate {
  constructor(private readonly investors: InvestorsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers?.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!token) throw new UnauthorizedException();
    req.investor = await this.investors.authenticate(token);
    return true;
  }
}
