import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const STOCK_QUANTITY_MAX = 1_000_000;

export class ReceiveUntracedDto {
  @ApiProperty({ example: 20, minimum: 1, maximum: STOCK_QUANTITY_MAX })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(STOCK_QUANTITY_MAX)
  quantity: number;

  @ApiPropertyOptional({
    example: 'Stock found in the back room',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
