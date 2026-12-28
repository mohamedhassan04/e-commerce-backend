import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductVariant } from 'src/modules/product/entities/product-variant.entity';
import { StockReceipt } from './entities/stock-receipt.entity';
import { StockCarton } from './entities/stock-carton.entity';
import { StockMovement } from './entities/stock-movement.entity';
import { StockAllocation } from './entities/stock-allocation.entity';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProductVariant,
      StockReceipt,
      StockCarton,
      StockMovement,
      StockAllocation,
    ]),
  ],
  controllers: [StockController],
  providers: [StockService],
  exports: [StockService],
})
export class StockModule {}
