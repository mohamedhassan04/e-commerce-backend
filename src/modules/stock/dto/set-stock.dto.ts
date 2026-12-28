import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { STOCK_QUANTITY_MAX } from './receive-untraced.dto';

export class SetStockDto {
  @ApiPropertyOptional({
    example: 42,
    minimum: 0,
    maximum: STOCK_QUANTITY_MAX,
    description: 'New total stock for the variant (absolute value).',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(STOCK_QUANTITY_MAX)
  stock: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
