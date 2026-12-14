import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ShippingMethod } from '../enums/shipping.enums';

export class ValidatePickupPointDto {
  @ApiProperty({ example: '79', description: 'Packeta branch / Z-BOX id' })
  @IsNotEmpty()
  @IsString()
  @Matches(/^\d{1,7}$/)
  pickupPointId: string;

  @ApiProperty({ enum: [ShippingMethod.PACKETA_PICKUP_POINT, ShippingMethod.PACKETA_ZBOX] })
  @IsNotEmpty()
  @IsIn([ShippingMethod.PACKETA_PICKUP_POINT, ShippingMethod.PACKETA_ZBOX])
  method: ShippingMethod;

  @ApiPropertyOptional({
    example: 1.2,
    description: 'Total cart weight in kg, used for max-weight validation',
  })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(50)
  @Type(() => Number)
  weightKg?: number;
}
