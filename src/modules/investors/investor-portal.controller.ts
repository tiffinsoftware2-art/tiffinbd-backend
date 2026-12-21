import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import {
  InvestorChangePasswordDto,
  InvestorLoginDto,
} from './dto/investor.dto';
import { InvestorAuthGuard } from './investor-auth.guard';
import { InvestorPortalService } from './investor-portal.service';
import { InvestorsService } from './investors.service';

// @Public() only switches OFF the staff guards; the investor routes are
// protected by InvestorAuthGuard (separately signed token).
@Public()
@Controller('api/v1/investor')
export class InvestorPortalController {
  constructor(
    private readonly investors: InvestorsService,
    private readonly portal: InvestorPortalService,
  ) {}

  @Post('auth/login')
  login(@Body() dto: InvestorLoginDto, @Req() req: { ip?: string }) {
    return this.investors.login(dto.username, dto.password, req.ip ?? '');
  }

  @UseGuards(InvestorAuthGuard)
  @Post('auth/change-password')
  changePassword(
    @Body() dto: InvestorChangePasswordDto,
    @Req() req: { investor: { id: string } },
  ) {
    return this.investors.changePassword(
      req.investor.id,
      dto.current_password,
      dto.new_password,
    );
  }

  @UseGuards(InvestorAuthGuard)
  @Get('portal/me')
  async me(
    @Req() req: { investor: { id: string; name: string; username: string } },
  ) {
    const { id, name, username } = req.investor;
    return { id, name, username, outlets: await this.investors.outletsOf(id) };
  }

  // The investor's outlets; with ?outlet=<id> just that one (only if theirs).
  private async ids(req: { investor: { id: string } }, outlet?: string) {
    const all = (await this.investors.outletsOf(req.investor.id)).map(
      (o) => o.id,
    );
    if (!outlet) return all;
    return all.includes(outlet) ? [outlet] : [];
  }

  @UseGuards(InvestorAuthGuard)
  @Get('portal/overview')
  async overview(
    @Req() req: { investor: { id: string } },
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('outlet') outlet?: string,
  ) {
    return this.portal.overview(await this.ids(req, outlet), from, to);
  }

  @UseGuards(InvestorAuthGuard)
  @Get('portal/sales')
  async sales(
    @Req() req: { investor: { id: string } },
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('outlet') outlet?: string,
  ) {
    return this.portal.sales(await this.ids(req, outlet), from, to);
  }

  @UseGuards(InvestorAuthGuard)
  @Get('portal/orders')
  async orders(
    @Req() req: { investor: { id: string } },
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('outlet') outlet?: string,
    @Query('page') page?: string,
  ) {
    return this.portal.orders(await this.ids(req, outlet), {
      from,
      to,
      page: Number(page) || 1,
    });
  }
}
