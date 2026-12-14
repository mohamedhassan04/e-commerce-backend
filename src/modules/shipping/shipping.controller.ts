import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ShippingService } from './shipping.service';
import { ValidatePickupPointDto } from './dto/validate-pickup-point.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from 'src/shared/decorators/roles.decorator';

@ApiTags('Shipping')
@Controller('shipping')
export class ShippingController {
  constructor(private readonly shippingService: ShippingService) {}

  @ApiOperation({ summary: 'Get server-owned shipping methods and prices' })
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('options')
  getOptions() {
    return {
      message: 'Shipping options retrieved successfully.',
      data: this.shippingService.getOptions(),
    };
  }

  @ApiOperation({ summary: 'Validate a selected Packeta pickup point' })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('packeta/validate-point')
  async validatePoint(@Body() dto: ValidatePickupPointDto) {
    const point = await this.shippingService.validatePickupPoint(
      dto.method,
      dto.pickupPointId,
      dto.weightKg ?? 1,
    );
    return {
      message: 'Pickup point validated successfully.',
      data: point,
    };
  }

  @ApiOperation({ summary: 'Get shipment state and tracking events (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('orders/:orderId')
  async getShipment(@Param('orderId') orderId: string) {
    const shipment = await this.shippingService.findByOrderId(orderId);
    return {
      message: 'Shipment retrieved successfully.',
      data: shipment,
    };
  }

  @ApiOperation({ summary: 'Retry packet creation (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('orders/:orderId/retry')
  async retry(@Param('orderId') orderId: string) {
    const shipment = await this.shippingService.retry(orderId);
    return {
      message: 'Shipment queued for retry.',
      data: shipment,
    };
  }

  @ApiOperation({ summary: 'Download the stored Packeta label (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Header('Cache-Control', 'no-store, private')
  @Get('orders/:orderId/label')
  async getLabel(
    @Param('orderId') orderId: string,
    @Res() response: Response,
  ) {
    const pdf = await this.shippingService.getLabel(orderId);
    response
      .type('application/pdf')
      .setHeader(
        'Content-Disposition',
        `inline; filename="packeta-${orderId}.pdf"`,
      )
      .send(pdf);
  }

  @ApiOperation({ summary: 'Cancel the Packeta packet (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('orders/:orderId/cancel-packet')
  async cancelPacket(@Param('orderId') orderId: string) {
    const shipment = await this.shippingService.cancelPacket(orderId);
    return {
      message: 'Packeta packet cancelled.',
      data: shipment,
    };
  }

  @ApiOperation({ summary: 'Synchronize tracking for one order (admin)' })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('orders/:orderId/sync-tracking')
  async syncTracking(@Param('orderId') orderId: string) {
    const shipment = await this.shippingService.syncTrackingForOrder(orderId);
    return {
      message: 'Tracking synchronized.',
      data: shipment,
    };
  }
}
