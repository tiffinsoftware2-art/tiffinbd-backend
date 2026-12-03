import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AlertStep } from './entities/alert-step.entity';
import { AlertConfigService } from './alert-config.service';
import { EscalationConfig } from './entities/escalation-config.entity';
import { ManualOrderConfig } from './entities/manual-order-config.entity';
import { MailService } from './mail.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [TypeOrmModule.forFeature([EscalationConfig, ManualOrderConfig, AlertStep])],
  controllers: [SettingsController],
  providers: [SettingsService, MailService, AlertConfigService],
  exports: [SettingsService, MailService, AlertConfigService],
})
export class SettingsModule {}
