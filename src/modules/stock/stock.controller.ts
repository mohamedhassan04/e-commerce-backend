import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from 'src/shared/decorators/roles.decorator';
import {
  GetUser,
  resolveRequestUserId,
} from 'src/shared/decorators/user.decorator';
import { StockService } from './stock.service';
import { StockQueryDto } from './dto/stock-query.dto';
import { ReceiveUntracedDto } from './dto/receive-untraced.dto';
import { ReceiveTracedDto } from './dto/receive-traced.dto';
import { SetStockDto } from './dto/set-stock.dto';
import { CreateAdjustmentDto } from './dto/create-adjustment.dto';

@ApiTags('Stock')
@Controller('stock')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class StockController {
  constructor(private readonly stockService: StockService) {}

  @ApiOperation({ summary: 'List product variants with stock levels (admin)' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Stock retrieved successfully.',
  })
  @Get('variants')
  listVariants(@Query() query: StockQueryDto) {
    return this.stockService.listVariants(query);
  }

  @ApiOperation({
    summary:
      'Get stock detail, lots, cartons and history for a variant (admin)',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Stock detail retrieved successfully.',
  })
  @Get('variants/:variantId')
  getVariant(@Param('variantId', ParseUUIDPipe) variantId: string) {
    return this.stockService.getVariantDetail(variantId);
  }

  @ApiOperation({ summary: 'Add stock without traceability (admin)' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Stock received successfully.',
  })
  @Post('variants/:variantId/untraced')
  receiveUntraced(
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: ReceiveUntracedDto,
    @GetUser() user: unknown,
  ) {
    return this.stockService.receiveUntraced(
      variantId,
      dto,
      resolveRequestUserId(user),
    );
  }

  @ApiOperation({
    summary: 'Add stock with supplier invoice traceability and cartons (admin)',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Stock received with invoice successfully.',
  })
  @Post('variants/:variantId/traced')
  receiveTraced(
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: ReceiveTracedDto,
    @GetUser() user: unknown,
  ) {
    return this.stockService.receiveTraced(
      variantId,
      dto,
      resolveRequestUserId(user),
    );
  }

  @ApiOperation({
    summary: 'Edit the total stock of a variant without traceability (admin)',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Stock updated successfully.',
  })
  @Patch('variants/:variantId')
  setStock(
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: SetStockDto,
    @GetUser() user: unknown,
  ) {
    return this.stockService.setStock(
      variantId,
      dto,
      resolveRequestUserId(user),
    );
  }

  @ApiOperation({
    summary:
      'Create a stock adjustment: loss, damage, inventory correction or other (admin)',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Stock adjustment saved successfully.',
  })
  @HttpCode(HttpStatus.OK)
  @Post('variants/:variantId/adjustments')
  createAdjustment(
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: CreateAdjustmentDto,
    @GetUser() user: unknown,
  ) {
    return this.stockService.createAdjustment(
      variantId,
      dto,
      resolveRequestUserId(user),
    );
  }
}
