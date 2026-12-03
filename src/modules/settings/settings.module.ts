import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AlertLevel } from './entities/alert-level.entity';
import { AlertLevelsService } from './alert-levels.service';
import { EscalationConfig } from './entities/escalation-config.entity';
import { ManualOrderConfig } from './entities/manual-order-config.entity';
import { MailService } from './mail.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  imports: [TypeOrmModule.forFeature([EscalationConfig, ManualOrderConfig, AlertLevel])],
  controllers: [SettingsController],
  providers: [SettingsService, MailService, AlertLevelsService],
  exports: [SettingsService, MailService, AlertLevelsService],
})
export class SettingsModule {}
