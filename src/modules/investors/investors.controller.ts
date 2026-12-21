import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Permission } from '../../common/decorators/permission.decorator';
import { PermissionLevel } from '../../common/permissions/permission-catalog';
import { Audit } from '../audit/audit.decorator';
import { CreateInvestorDto, UpdateInvestorDto } from './dto/investor.dto';
import { InvestorsService } from './investors.service';

// Staff side: who can open the Investor Portal. Controlled by the
// "Investors" row on the Permissions page (Super Admin always has Edit).
@Controller('api/v1/investors')
@Permission('investors', PermissionLevel.VIEW)
export class InvestorsController {
  constructor(private readonly investors: InvestorsService) {}

  @Get()
  list() {
    return this.investors.list();
  }

  @Post()
  @Permission('investors', PermissionLevel.EDIT)
  @Audit('INVESTOR_CREATE', 'investor')
  create(@Body() dto: CreateInvestorDto) {
    return this.investors.create(dto);
  }

  @Patch(':id')
  @Permission('investors', PermissionLevel.EDIT)
  @Audit('INVESTOR_UPDATE', 'investor')
  update(@Param('id') id: string, @Body() dto: UpdateInvestorDto) {
    return this.investors.update(id, dto);
  }
}
