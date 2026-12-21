import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProfitModule } from '../profit/profit.module';
import { Branch } from '../branches/entities/branch.entity';
import { Investor } from './entities/investor.entity';
import { InvestorOutlet } from './entities/investor-outlet.entity';
import { InvestorAuthGuard } from './investor-auth.guard';
import { InvestorPortalController } from './investor-portal.controller';
import { InvestorPortalService } from './investor-portal.service';
import { InvestorsController } from './investors.controller';
import { InvestorsService } from './investors.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Investor, InvestorOutlet, Branch]),
    JwtModule.register({}),
    ProfitModule,
  ],
  controllers: [InvestorsController, InvestorPortalController],
  providers: [InvestorsService, InvestorPortalService, InvestorAuthGuard],
})
export class InvestorsModule {}
