import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { StockAdjustmentType } from '../enums/stock.enums';
import { STOCK_QUANTITY_MAX } from './receive-untraced.dto';

export class CreateAdjustmentDto {
  @ApiProperty({ enum: StockAdjustmentType })
  @IsEnum(StockAdjustmentType)
  type: StockAdjustmentType;

  @ApiPropertyOptional({
    description:
      'Pieces removed (LOSS, DAMAGE: positive) or signed change (OTHER: positive or negative).',
    example: 2,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-STOCK_QUANTITY_MAX)
  @Max(STOCK_QUANTITY_MAX)
  quantity?: number;

  @ApiPropertyOptional({
    description: 'Actual counted stock (INVENTORY_CORRECTION only).',
    example: 48,
    minimum: 0,
    maximum: STOCK_QUANTITY_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(STOCK_QUANTITY_MAX)
  targetStock?: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
