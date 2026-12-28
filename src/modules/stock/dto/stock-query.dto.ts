import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumberString, IsOptional, IsString } from 'class-validator';
import { StockStatusFilter } from '../enums/stock.enums';

export class StockQueryDto {
  @ApiPropertyOptional({ default: 15, description: 'Items per page' })
  @IsOptional()
  @IsNumberString()
  limit?: string;

  @ApiPropertyOptional({ default: 1, description: 'Page number' })
  @IsOptional()
  @IsNumberString()
  page?: string;

  @ApiPropertyOptional({
    description: 'Search by product name, variant size or SKU',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    enum: StockStatusFilter,
    description: 'Filter by stock level: all, low, out or in',
  })
  @IsOptional()
  @IsIn(Object.values(StockStatusFilter))
  status?: StockStatusFilter;
}
