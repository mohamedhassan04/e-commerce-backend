import { AuthenticationModule } from 'src/modules/auth/auth.module';
import { CategoryModule } from 'src/modules/category/category.module';
import { ContactsModule } from 'src/modules/contacts/contacts.module';
import { HeroSectionModule } from 'src/modules/hero-section/hero-section.module';
import { OrderModule } from 'src/modules/order/order.module';
import { ProductModule } from 'src/modules/product/product.module';
import { PromoPopupModule } from 'src/modules/promo-popup/promo-popup.module';
import { PromoSectionModule } from 'src/modules/promo-section/promo-section.module';
import { ShippingModule } from 'src/modules/shipping/shipping.module';
import { StatsModule } from 'src/modules/stats/stats.module';
import { StockModule } from 'src/modules/stock/stock.module';
import { UsersModule } from 'src/modules/users/users.module';
import { WithdrawModule } from 'src/modules/withdraw/withdraw.module';

export const AllModules = [
  AuthenticationModule,
  UsersModule,
  ProductModule,
  StockModule,
  CategoryModule,
  OrderModule,
  HeroSectionModule,
  PromoPopupModule,
  PromoSectionModule,
  ShippingModule,
  StatsModule,
  WithdrawModule,
  ContactsModule,
];
