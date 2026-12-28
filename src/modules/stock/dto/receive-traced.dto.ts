import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { STOCK_QUANTITY_MAX } from './receive-untraced.dto';

export class ReceiveTracedDto {
  @ApiProperty({ example: 'FACT-2026-001', maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  supplierInvoiceNumber: string;

  @ApiProperty({
    example: '2026-12-26',
    description: 'Supplier invoice date (YYYY-MM-DD)',
  })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'invoiceDate must use the YYYY-MM-DD format',
  })
  invoiceDate: string;

  @ApiProperty({ example: 100, minimum: 1, maximum: STOCK_QUANTITY_MAX })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(STOCK_QUANTITY_MAX)
  quantity: number;

  @ApiPropertyOptional({
    example: 10,
    minimum: 1,
    maximum: 500,
    description: 'Number of cartons. Must be paired with quantityPerCarton.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  cartonsCount?: number;

  @ApiPropertyOptional({
    example: 10,
    minimum: 1,
    maximum: STOCK_QUANTITY_MAX,
    description:
      'Pieces per carton. cartonsCount × quantityPerCarton must equal quantity.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(STOCK_QUANTITY_MAX)
  quantityPerCarton?: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
