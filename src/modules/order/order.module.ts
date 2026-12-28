import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderShippingAddress } from './entities/order-shipping-address.entity';
import { OrderInvoice } from './entities/order-invoice.entity';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { SendMailModule } from 'src/shared/send-mail/send-mail.module';
import { OrderEmailListener } from './order-email.listener';
import { ShippingModule } from '../shipping/shipping.module';
import { StockModule } from '../stock/stock.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order,
      OrderItem,
      OrderShippingAddress,
      OrderInvoice,
    ]),
    SendMailModule,
    ShippingModule,
    StockModule,
  ],
  controllers: [OrderController],
  providers: [OrderService, OrderEmailListener],
  exports: [OrderService],
})
export class OrderModule {}
