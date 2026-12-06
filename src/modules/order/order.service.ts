import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { createHash, randomBytes } from 'crypto';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { OrderShippingAddress } from './entities/order-shipping-address.entity';
import { OrderInvoice } from './entities/order-invoice.entity';
import { ProductVariant } from 'src/modules/product/entities/product-variant.entity';
import { Product } from 'src/modules/product/entities/product.entity';
import { Address } from 'src/modules/users/entities/address.entity';
import { PhoneNumber } from 'src/modules/users/entities/phone-number.entity';
import { Users } from 'src/modules/users/entities/user.entity';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { BulkUpdateOrderStatusDto } from './dto/bulk-update-order-status.dto';
import { ValidateCartStockDto } from './dto/validate-cart-stock.dto';
import { ProductQueryDto } from 'src/shared/dto/pagination-query.dto';
import { OrderQueryDto } from './dto/order-query.dto';
import { generateOrderNumber, applyDiscount } from 'src/shared/utils/utils';
import { OrderCreatedEvent } from './events/order-created.event';
import { OrderStatusUpdatedEvent } from './events/order-status-updated.event';
import { ContentTranslationService } from 'src/shared/node/content-translation.service';
import { OrderStatus } from 'src/shared/enum/enum.type';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';
import {
  createInvoiceNumber,
  formatInvoiceDate,
  formatInvoiceMoney,
  InvoiceData,
} from 'src/shared/send-mail/invoice-data';
import { InvoicePdfService } from 'src/shared/send-mail/invoice-pdf.service';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly _dataSource: DataSource,
    @InjectRepository(Order)
    private readonly _orderRepo: Repository<Order>,
    @InjectRepository(OrderInvoice)
    private readonly invoiceRepo: Repository<OrderInvoice>,
    private readonly eventEmitter: EventEmitter2,
    private readonly _translationService: ContentTranslationService,
    private readonly configService: ConfigService,
    private readonly invoicePdfService: InvoicePdfService,
  ) {}

  private createGuestTrackingUrl(token: string): string {
    const configuredFrontendUrl =
      this.configService.get<string>('FRONTEND_PATH');
    if (!configuredFrontendUrl) {
      throw new Error('FRONTEND_PATH must be configured for guest order tracking.');
    }
    const frontendBase = new URL(configuredFrontendUrl);
    const isDevelopment =
      this.configService.get<string>('MODE') === 'DEV' &&
      this.configService.get<string>('NODE_ENV') !== 'production';
    const isLocalHost =
      frontendBase.hostname === 'localhost' ||
      frontendBase.hostname === '127.0.0.1' ||
      frontendBase.hostname === '::1';
    if (frontendBase.protocol !== 'https:' && !(isDevelopment && isLocalHost)) {
      throw new Error('Guest tracking requires an HTTPS frontend URL outside development.');
    }
    if (!isDevelopment && isLocalHost) {
      throw new Error('FRONTEND_PATH must use the public domain outside development.');
    }

    const trackingUrl = new URL('/guest-order', frontendBase);
    trackingUrl.hash = token;
    return trackingUrl.toString();
  }

  private revokeGuestTracking(order: Order, status: OrderStatus): void {
    if (order.guestTrackingTokenHash && status === OrderStatus.DELIVERED) {
      order.guestTrackingTokenHash = null;
      order.guestTrackingRevokedAt = new Date();
    }
  }

  private async attachOrderProductTranslations(
    orders: Order[],
  ): Promise<Order[]> {
    const products = orders
      .flatMap((order) => order.items ?? [])
      .map((item) => item.productVariant?.product)
      .filter((product): product is Product => Boolean(product));
    if (!products.length) return orders;

    const translatedProducts = await this._translationService.attach(
      'product',
      [...new Map(products.map((product) => [product.id, product])).values()],
    );
    const productsById = new Map(
      translatedProducts.map((product) => [product.id, product]),
    );

    for (const order of orders) {
      for (const item of order.items ?? []) {
        const product = item.productVariant?.product;
        if (product) {
          item.productVariant.product = productsById.get(product.id) ?? product;
        }
      }
    }
    return orders;
  }

  private async buildInvoiceData(
    order: Order,
    customerName: string | null,
    recipientEmail: string | null,
  ): Promise<InvoiceData> {
    const products = (order.items ?? [])
      .map((item) => item.productVariant?.product)
      .filter((product): product is Product => Boolean(product));
    const translatedProducts = await this._translationService.attach(
      'product',
      [...new Map(products.map((product) => [product.id, product])).values()],
    );
    const productsById = new Map(
      translatedProducts.map((product) => [product.id, product]),
    );
    const address = order.shippingAddress;
    const items = (order.items ?? []).map((item) => {
      const unit = Number(item.price) || 0;
      const product = item.productVariant?.product;
      const productName = product
        ? productsById.get(product.id)?.translations?.cz?.name || product.name
        : null;

      return {
        code: item.productVariant?.sku || '[TODO: kód produktu]',
        description: productName
          ? `${productName} ${item.productVariant?.size || ''}`.trim()
          : item.productVariant?.size || '[TODO: název produktu]',
        quantity: item.quantity,
        unitPrice: formatInvoiceMoney(unit),
        lineTotal: formatInvoiceMoney(unit * item.quantity),
        vat: '[TODO: sazba a částka DPH]',
      };
    });

    return {
      number: createInvoiceNumber(order.orderNumber, order.createdAt),
      issueDate: formatInvoiceDate(order.createdAt),
      supplyDate: '[TODO: datum dodání / uskutečnění zdanitelného plnění]',
      dueDate: '[TODO: datum splatnosti]',
      paymentMethod: '[TODO: způsob úhrady není uložen u objednávky]',
      paymentReference: '[TODO: variabilní symbol]',
      vatStatus: '[TODO: ověřit plátcovství DPH]',
      seller: {
        name: 'Zitouna Trade s.r.o.',
        address: 'Školská 689/20, Nové Město, 110 00 Praha 1, Česká republika',
        ico: '30043468',
        dic: '[TODO: ověřit DIČ]',
        registry: 'Zapsána u Městského soudu v Praze, oddíl C, vložka 456373',
        email: 'info@mamolej.cz',
        phone: '+420 770 624 062',
        bankAccount: '[TODO: bankovní účet prodávajícího]',
      },
      buyer: {
        name: customerName || '[TODO: jméno kupujícího]',
        address: address
          ? `${address.street} ${address.streetNumber}, ${address.zipCode} ${address.city}`
          : '[TODO: fakturační adresa]',
        email: recipientEmail || '[TODO: email kupujícího]',
        phone: address?.phoneNumber || '[TODO: telefon kupujícího]',
        businessIds: '[TODO: IČO/DIČ kupujícího, pokud je kupujícím firma]',
      },
      items,
      itemsTotal: formatInvoiceMoney(Number(order.total)),
      shipping: '[TODO: zvolená doprava a její cena nejsou uloženy]',
      totalDue: '[TODO: konečná částka včetně dopravy]',
    };
  }

  // @desc Create a new order
  // @route POST /order
  async createOrder(createOrderDto: CreateOrderDto, userId: string | null) {
    const isGuest = !userId;

    if (isGuest) {
      if (!createOrderDto.guestEmail) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_EMAIL_REQUIRED),
        );
      }
      if (!createOrderDto.guestFirstName) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_FIRST_NAME_REQUIRED),
        );
      }
      if (!createOrderDto.guestLastName) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_LAST_NAME_REQUIRED),
        );
      }
      if (createOrderDto.addressId) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_NO_SAVED_ADDRESS),
        );
      }
      if (createOrderDto.phoneNumberId) {
        throw new BadRequestException(
          apiError(ErrorCode.ORDER_GUEST_NO_SAVED_PHONE),
        );
      }
    }

    if (!createOrderDto.addressId && !createOrderDto.manualAddress) {
      throw new BadRequestException(
        apiError(ErrorCode.ORDER_ADDRESS_REQUIRED),
      );
    }

    if (createOrderDto.addressId && createOrderDto.manualAddress) {
      throw new BadRequestException(
        apiError(ErrorCode.ORDER_ADDRESS_CONFLICT),
      );
    }

    const manualPhoneNumber =
      createOrderDto.phoneNumber ?? createOrderDto.manualAddress?.phoneNumber;

    if (!createOrderDto.phoneNumberId && !manualPhoneNumber) {
      throw new BadRequestException(
        apiError(ErrorCode.ORDER_PHONE_REQUIRED),
      );
    }

    if (createOrderDto.phoneNumberId && manualPhoneNumber) {
      throw new BadRequestException(
        apiError(ErrorCode.ORDER_PHONE_CONFLICT),
      );
    }

    const guestTrackingToken = isGuest
      ? randomBytes(32).toString('base64url')
      : null;
    const guestTrackingExpiresAt = guestTrackingToken
      ? new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
      : null;

    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let orderCreatedEvent: OrderCreatedEvent | null = null;

    try {
      let street: string;
      let streetNumber: string;
      let city: string;
      let zipCode: string;
      let phoneNumber: string;

      if (createOrderDto.addressId) {
        const address = await queryRunner.manager.findOne(Address, {
          where: { id: createOrderDto.addressId, user: { id: userId } },
        });
        if (!address) {
          throw new NotFoundException(apiError(ErrorCode.ADDRESS_NOT_FOUND));
        }
        street = address.street;
        streetNumber = address.streetNumber;
        city = address.city;
        zipCode = address.zipCode;
      } else {
        street = createOrderDto.manualAddress.street;
        streetNumber = createOrderDto.manualAddress.streetNumber;
        city = createOrderDto.manualAddress.city;
        zipCode = createOrderDto.manualAddress.zipCode;
      }

      if (createOrderDto.phoneNumberId) {
        const savedPhoneNumber = await queryRunner.manager.findOne(
          PhoneNumber,
          {
            where: {
              id: createOrderDto.phoneNumberId,
              user: { id: userId },
            },
          },
        );
        if (!savedPhoneNumber) {
          throw new NotFoundException(apiError(ErrorCode.PHONE_NOT_FOUND));
        }
        phoneNumber = savedPhoneNumber.phoneNumber;
      } else {
        phoneNumber = manualPhoneNumber!;
      }

      let total = 0;
      const orderItems: OrderItem[] = [];

      for (const item of createOrderDto.items) {
        const variant = await queryRunner.manager
          .createQueryBuilder(ProductVariant, 'variant')
          .innerJoinAndSelect('variant.product', 'product')
          .setLock('pessimistic_write')
          .where('variant.id = :id', { id: item.productVariantId })
          .getOne();

        if (!variant) {
          throw new NotFoundException(
            apiError(ErrorCode.ORDER_VARIANT_NOT_FOUND, {
              id: item.productVariantId,
            }),
          );
        }

        if (variant.stock < item.quantity) {
          throw new BadRequestException(
            apiError(ErrorCode.ORDER_INSUFFICIENT_STOCK, {
              size: variant.size,
              available: variant.stock,
              requested: item.quantity,
            }),
          );
        }

        variant.stock -= item.quantity;
        await queryRunner.manager.save(ProductVariant, variant);

        const originalPrice = Number(variant.price) || 0;
        const unitPrice = applyDiscount(
          originalPrice,
          variant.product?.discountPercent,
        );
        const itemTotal = unitPrice * item.quantity;
        total += itemTotal;

        const orderItem = queryRunner.manager.create(OrderItem, {
          quantity: item.quantity,
          price: unitPrice,
          originalPrice: unitPrice < originalPrice ? originalPrice : null,
          productVariant: variant,
        });
        orderItems.push(orderItem);
      }

      total = Math.round(total * 100) / 100;

      const shippingAddress = queryRunner.manager.create(OrderShippingAddress, {
        street,
        streetNumber,
        city,
        zipCode,
        phoneNumber,
      });

      const order = queryRunner.manager.create(Order, {
        orderNumber: await generateOrderNumber(queryRunner),
        total,
        emailLanguage: createOrderDto.language ?? 'en',
        user: userId ? { id: userId } : null,
        guestEmail: isGuest ? createOrderDto.guestEmail : null,
        guestFirstName: isGuest ? createOrderDto.guestFirstName : null,
        guestLastName: isGuest ? createOrderDto.guestLastName : null,
        guestTrackingTokenHash: guestTrackingToken
          ? createHash('sha256').update(guestTrackingToken).digest('hex')
          : null,
        guestTrackingExpiresAt,
        guestTrackingRevokedAt: null,
        items: orderItems,
        shippingAddress,
      });

      await queryRunner.manager.save(Order, order);
      const customer = userId
        ? await queryRunner.manager.findOne(Users, { where: { id: userId } })
        : null;
      const recipientEmail = isGuest
        ? createOrderDto.guestEmail
        : customer?.email;
      const customerName = isGuest
        ? `${createOrderDto.guestFirstName} ${createOrderDto.guestLastName}`
        : customer
          ? `${customer.firstName} ${customer.lastName}`
          : null;
      const invoice = await this.buildInvoiceData(
        order,
        customerName,
        recipientEmail ?? null,
      );
      await queryRunner.manager.save(
        OrderInvoice,
        queryRunner.manager.create(OrderInvoice, {
          invoiceNumber: invoice.number,
          invoiceData: invoice as unknown as Record<string, unknown>,
          order,
        }),
      );

      if (recipientEmail) {
        const emailLanguage = createOrderDto.language ?? 'en';
        const translatedProducts = await this._translationService.attach(
          'product',
          orderItems
            .map((item) => item.productVariant?.product)
            .filter((product): product is Product => Boolean(product)),
        );
        const productsById = new Map(
          translatedProducts.map((product) => [product.id, product]),
        );
        let savings = 0;
        const emailItems = orderItems.map((item) => {
          const unit = Number(item.price) || 0;
          const originalUnit =
            item.originalPrice != null ? Number(item.originalPrice) : 0;
          const hasSaving = originalUnit > unit;
          if (hasSaving) {
            savings += (originalUnit - unit) * item.quantity;
          }
          const product = item.productVariant?.product;
          const productName = product
            ? productsById.get(product.id)?.translations?.[emailLanguage]
                ?.name || product.name
            : null;
          return {
            productName: productName
              ? `${productName} ${item.productVariant?.size || ''}`.trim()
              : item.productVariant?.size || 'Item',
            quantity: item.quantity,
            priceTTC: Math.round(unit * item.quantity * 100) / 100,
            originalPriceTTC: hasSaving
              ? Math.round(originalUnit * item.quantity * 100) / 100
              : null,
          };
        });
        orderCreatedEvent = new OrderCreatedEvent(order.id, recipientEmail, {
          language: emailLanguage,
          ref: order.orderNumber,
          clientName: customerName,
          items: emailItems,
          totalTTC: total,
          savings: Math.round(savings * 100) / 100,
          invoice,
          ...(guestTrackingToken
            ? { guestTrackingUrl: this.createGuestTrackingUrl(guestTrackingToken) }
            : {}),
        });
      }
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    if (orderCreatedEvent) {
      try {
        this.eventEmitter.emit('order.created', orderCreatedEvent);
      } catch (error) {
        this.logger.error(
          `Failed to dispatch order confirmation email for order ${orderCreatedEvent.orderId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    return {
      message: 'Order placed successfully.',
      HttpStatus: HttpStatus.CREATED,
    };
  }

  async getInvoicePdf(orderId: string): Promise<{ filename: string; content: Buffer }> {
    let storedInvoice = await this.invoiceRepo.findOne({
      where: { order: { id: orderId } },
    });

    if (!storedInvoice) {
      const order = await this._orderRepo
        .createQueryBuilder('order')
        .withDeleted()
        .leftJoinAndSelect('order.items', 'items')
        .leftJoinAndSelect('items.productVariant', 'productVariant')
        .leftJoinAndSelect('productVariant.product', 'product')
        .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
        .leftJoin('order.user', 'user')
        .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
        .where('order.id = :orderId', { orderId })
        .getOne();

      if (!order) {
        throw new NotFoundException(
          apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
        );
      }

      const customerName = order.user
        ? `${order.user.firstName} ${order.user.lastName}`
        : [order.guestFirstName, order.guestLastName].filter(Boolean).join(' ');
      const invoiceData = await this.buildInvoiceData(
        order,
        customerName || null,
        order.user?.email ?? order.guestEmail,
      );
      storedInvoice = await this.invoiceRepo.save(
        this.invoiceRepo.create({
          invoiceNumber: invoiceData.number,
          invoiceData: invoiceData as unknown as Record<string, unknown>,
          order,
        }),
      );
    }

    const invoiceData = storedInvoice.invoiceData as unknown as InvoiceData;
    return {
      filename: `${storedInvoice.invoiceNumber}.pdf`,
      content: await this.invoicePdfService.createPdf(invoiceData),
    };
  }

  async validateCartStock(dto: ValidateCartStockDto) {
    const variant = await this._dataSource
      .getRepository(ProductVariant)
      .findOne({
        where: { id: dto.productVariantId },
      });
    if (!variant) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_OPTION_UNAVAILABLE),
      );
    }

    return {
      valid: dto.quantity <= variant.stock,
      availableStock: variant.stock,
    };
  }

  // @desc Get the minimal status for a guest order using its private bearer token
  async getGuestOrderTracking(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_TRACKING_INVALID));
    }

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const now = new Date();
    const order = await this._orderRepo
      .createQueryBuilder('order')
      .select([
        'order.orderNumber',
        'order.status',
        'order.createdAt',
        'order.updatedAt',
      ])
      .where('order.guestTrackingTokenHash = :tokenHash', { tokenHash })
      .andWhere('order.guestTrackingExpiresAt > :now', { now })
      .andWhere('order.user_id IS NULL')
      .andWhere('order.guestTrackingRevokedAt IS NULL')
      .andWhere('order.status NOT IN (:...closedStatuses)', {
        closedStatuses: [OrderStatus.DELIVERED],
      })
      .getOne();

    if (!order) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_TRACKING_INVALID));
    }

    return {
      message: 'Guest order status retrieved successfully.',
      data: {
        orderNumber: order.orderNumber,
        status: order.status,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      },
    };
  }

  // @desc Get user orders with pagination
  // @route GET /order/my-orders
  async findUserOrders(userId: string, query: ProductQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const qb = this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoin('items.productVariant', 'productVariant')
      .addSelect(['productVariant.id', 'productVariant.size'])
      .leftJoin('productVariant.product', 'product')
      .addSelect(['product.id', 'product.name'])
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .where('order.user.id = :userId', { userId })
      .orderBy('order.createdAt', 'DESC')
      .skip(skip)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();
    await this.attachOrderProductTranslations(data);

    return {
      message: 'Orders retrieved successfully.',
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // @desc Get all orders with pagination and filters (admin)
  // @route GET /order/all
  async findAllOrders(query: OrderQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const qb = this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoin('items.productVariant', 'productVariant')
      .addSelect(['productVariant.id', 'productVariant.size'])
      .leftJoin('productVariant.product', 'product')
      .addSelect(['product.id', 'product.name'])
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email']);

    if (query.orderNumber) {
      qb.andWhere('order.orderNumber ILIKE :orderNumber', {
        orderNumber: `%${query.orderNumber}%`,
      });
    }

    if (query.status) {
      qb.andWhere('order.status = :status', { status: query.status });
    }

    qb.orderBy('order.createdAt', 'DESC').skip(skip).take(limit);

    const [data, total] = await qb.getManyAndCount();
    await this.attachOrderProductTranslations(data);

    return {
      message: 'Orders retrieved successfully.',
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // @desc Get order by ID
  // @route GET /order/:id
  async findOrderById(orderId: string) {
    const order = await this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'productVariant')
      .leftJoinAndSelect('productVariant.product', 'product')
      .leftJoinAndSelect('order.shippingAddress', 'shippingAddress')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId })
      .getOne();

    if (!order) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
      );
    }

    await this.attachOrderProductTranslations([order]);

    return {
      message: 'Order retrieved successfully.',
      data: order,
    };
  }

  // @desc Update order status (admin)
  // @route PATCH /order/:id/status
  async updateOrderStatus(orderId: string, dto: UpdateOrderStatusDto) {
    if (dto.status === OrderStatus.CANCELLED) {
      return this.cancelOrder(orderId, null, true);
    }

    const order = await this._orderRepo
      .createQueryBuilder('order')
      .leftJoin('order.user', 'user')
      .addSelect(['user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId })
      .getOne();

    if (!order) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
      );
    }

    order.status = dto.status;
    this.revokeGuestTracking(order, dto.status);
    if (dto.status === OrderStatus.DELIVERED) {
      order.deliveredAt = new Date();
    }
    await this._orderRepo.save(order);
    this.emitOrderStatusUpdated(order);

    return {
      message: 'Order status updated successfully.',
      httpStatus: HttpStatus.OK,
    };
  }

  // @desc Bulk update order status (admin)
  // @route PATCH /order/bulk-status
  async bulkUpdateOrderStatus(dto: BulkUpdateOrderStatusDto) {
    if (dto.status === OrderStatus.CANCELLED) {
      const ids = [...new Set(dto.ids)];
      const ordersToCancel = await this._orderRepo.find({
        where: { id: In(ids) },
      });
      if (ordersToCancel.length !== ids.length) {
        throw new NotFoundException(apiError(ErrorCode.ORDER_NONE_FOUND));
      }
      if (ordersToCancel.some((order) => order.status !== OrderStatus.PENDING)) {
        throw new BadRequestException(apiError(ErrorCode.ORDER_NOT_PENDING));
      }

      for (const order of ordersToCancel) {
        await this.cancelOrder(order.id, null, true);
      }

      return {
        message: `${ordersToCancel.length} order(s) cancelled successfully.`,
        httpStatus: HttpStatus.OK,
      };
    }

    const orders = await this._orderRepo
      .createQueryBuilder('order')
      .leftJoin('order.user', 'user')
      .addSelect(['user.firstName', 'user.lastName', 'user.email'])
      .where('order.id IN (:...ids)', { ids: dto.ids })
      .getMany();

    if (orders.length === 0) {
      throw new NotFoundException(apiError(ErrorCode.ORDER_NONE_FOUND));
    }

    for (const order of orders) {
      order.status = dto.status;
      this.revokeGuestTracking(order, dto.status);
      if (dto.status === OrderStatus.DELIVERED) {
        order.deliveredAt = new Date();
      }
    }

    await this._orderRepo.save(orders);

    for (const order of orders) {
      this.emitOrderStatusUpdated(order);
    }

    return {
      message: `${orders.length} order(s) status updated successfully.`,
      httpStatus: HttpStatus.OK,
    };
  }

  private emitOrderStatusUpdated(order: Order): void {
    const recipientEmail = order.user?.email || order.guestEmail;
    if (!recipientEmail) return;

    const customerName = order.user
      ? `${order.user.firstName} ${order.user.lastName}`
      : `${order.guestFirstName} ${order.guestLastName}`;

    try {
      this.eventEmitter.emit(
        'order.status.updated',
        new OrderStatusUpdatedEvent(order.id, recipientEmail, {
          language: order.emailLanguage ?? 'en',
          ref: order.orderNumber,
          clientName: customerName,
          status: order.status,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to dispatch order status update email for order ${order.id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  // @desc Cancel pending order
  // @route PATCH /order/:id/cancel
  async cancelOrder(
    orderId: string,
    userId: string | null,
    isAdmin = false,
  ) {
    const query = this._orderRepo
      .createQueryBuilder('order')
      .withDeleted()
      .leftJoinAndSelect('order.items', 'items')
      .leftJoinAndSelect('items.productVariant', 'productVariant')
      .leftJoin('order.user', 'user')
      .addSelect(['user.id', 'user.firstName', 'user.lastName', 'user.email'])
      .where('order.id = :orderId', { orderId });
    if (!isAdmin) {
      query.andWhere('user.id = :userId', { userId });
    }
    const order = await query.getOne();

    if (!order) {
      throw new NotFoundException(
        apiError(ErrorCode.ORDER_NOT_FOUND, { id: orderId }),
      );
    }

    if (order.status !== 'PENDING') {
      throw new BadRequestException(apiError(ErrorCode.ORDER_NOT_PENDING));
    }

    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      for (const item of order.items) {
        const variant = await queryRunner.manager
          .createQueryBuilder(ProductVariant, 'variant')
          .withDeleted()
          .setLock('pessimistic_write')
          .where('variant.id = :id', { id: item.productVariant.id })
          .getOne();

        if (variant) {
          variant.stock += item.quantity;
          await queryRunner.manager.save(ProductVariant, variant);
        }
      }

      order.status = 'CANCELLED' as any;
      await queryRunner.manager.save(Order, order);
      await queryRunner.commitTransaction();

      this.emitOrderStatusUpdated(order);

      return {
        message: 'Order cancelled successfully.',
        httpStatus: HttpStatus.OK,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
