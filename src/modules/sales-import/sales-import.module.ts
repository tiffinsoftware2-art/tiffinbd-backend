import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SalesImportBatch } from './entities/sales-import-batch.entity';
import { SalesImportController } from './sales-import.controller';
import { SalesImportService } from './sales-import.service';

@Module({
  imports: [TypeOrmModule.forFeature([SalesImportBatch])],
  controllers: [SalesImportController],
  providers: [SalesImportService],
})
export class SalesImportModule {}
