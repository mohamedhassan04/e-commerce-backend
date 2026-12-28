import {
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CreateProductDto } from './dto/create-product.dto';
import { RateProductDto } from './dto/rate-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { Product } from './entities/product.entity';
import { ProductImage } from './entities/product-image.entity';
import { ProductVariant } from './entities/product-variant.entity';
import { ProductRating } from './entities/product-rating.entity';
import { Category } from 'src/modules/category/entities/category.entity';
import { ProductQueryDto } from 'src/shared/dto/pagination-query.dto';
import { existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { formatProductImages } from 'src/shared/utils/utils';
import { processProductImage } from 'src/shared/sharp/image-processing';
import { Users } from '../users/entities/user.entity';
import { ContentTranslationService } from 'src/shared/node/content-translation.service';
import { ContentTranslation } from 'src/shared/node/content-translation.entity';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';

@Injectable()
export class ProductService {
  constructor(
    private readonly _dataSource: DataSource,
    @InjectRepository(Product)
    private readonly _productRepo: Repository<Product>,
    @InjectRepository(ProductRating)
    private readonly _ratingRepo: Repository<ProductRating>,
    private readonly _translationService: ContentTranslationService,
  ) {}

  private async attachProductTranslations<T extends Product>(products: T[]) {
    const translatedProducts = await this._translationService.attach(
      'product',
      products,
    );
    const categories = Array.from(
      new Map(
        products
          .filter((product) => product.category)
          .map((product) => [product.category.id, product.category]),
      ).values(),
    );
    const translatedCategories = await this._translationService.attach(
      'category',
      categories,
    );
    const categoriesById = new Map(
      translatedCategories.map((category) => [category.id, category]),
    );
    return translatedProducts.map((product) => ({
      ...product,
      category: product.category
        ? categoriesById.get(product.category.id)
        : product.category,
    }));
  }

  /**
   * Joins with variants/images multiply the raw rows (one per joined row),
   * so raw[i] does not line up with entities[i]. Ratings must be keyed by
   * product id instead of by index.
   */
  private attachRatings<T extends { id: string }>(
    products: T[],
    rawRows: Record<string, unknown>[],
  ): Array<T & { rating: number; ratingCount: number }> {
    const ratings = new Map<string, { rating: number; ratingCount: number }>();

    for (const row of rawRows) {
      const productId = row.product_id as string | undefined;
      if (!productId || ratings.has(productId)) continue;
      ratings.set(productId, {
        rating: Number(row._avg_rating ?? 0),
        ratingCount: Number(row._rating_count ?? 0),
      });
    }

    return products.map((product) => {
      const entry = ratings.get(product.id);
      return {
        ...product,
        rating: entry?.rating ?? 0,
        ratingCount: entry?.ratingCount ?? 0,
      };
    });
  }

  async createProduct(
    createProductDto: CreateProductDto,
    files: Express.Multer.File[],
  ) {
    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // If categoryId is provided, verify the category exists
      let category: Category | null = null;
      if (createProductDto.categoryId) {
        category = await queryRunner.manager.findOne(Category, {
          where: { id: createProductDto.categoryId },
        });
        if (!category) {
          throw new NotFoundException(
            apiError(ErrorCode.PRODUCT_CATEGORY_NOT_FOUND, {
              id: createProductDto.categoryId,
            }),
          );
        }
      }

      const savedProduct = await queryRunner.manager.save(
        Product,
        queryRunner.manager.create(Product, {
          name: createProductDto.name,
          description: createProductDto.description,
          isActive: createProductDto.isActive ?? true,
          discountPercent: createProductDto.discountPercent ?? 0,
          category: category,
        }),
      );
      await this._translationService.save(
        'product',
        savedProduct.id,
        createProductDto.translations ?? {},
        queryRunner.manager.getRepository(ContentTranslation),
      );

      let savedVariants: ProductVariant[] = [];
      if (createProductDto.variants?.length) {
        // Variants always start at 0 stock. Stock is received only from the
        // Stock page (with invoice traceability or as an untraced lot) so the
        // FIFO ledger stays the single source of truth.
        const variants = createProductDto.variants.map((v, index) =>
          queryRunner.manager.create(ProductVariant, {
            size: v.size,
            price: v.price,
            stock: 0,
            sku: v.sku,
            weightGrams: v.weightGrams ?? 0,
            order: index,
            product: savedProduct,
          }),
        );
        savedVariants = await queryRunner.manager.save(
          ProductVariant,
          variants,
        );
      }

      if (files?.length) {
        await Promise.all(files.map((file) => processProductImage(file.path)));

        const images = files.map((file, index) =>
          queryRunner.manager.create(ProductImage, {
            url: `/uploads/${file.filename}`,
            alt: file.originalname,
            isPrimary: index === 0,
            product: savedProduct,
          }),
        );
        await queryRunner.manager.save(ProductImage, images);
      }

      await queryRunner.commitTransaction();

      return {
        message: 'Product created successfully.',
        HttpStatus: HttpStatus.CREATED,
        data: {
          id: savedProduct.id,
          name: savedProduct.name,
          variantIds: savedVariants.map((variant) => variant.id),
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw new InternalServerErrorException(
        apiError(ErrorCode.PRODUCT_CREATE_FAILED),
      );
    } finally {
      await queryRunner.release();
    }
  }

  async updateProduct(
    id: string,
    updateProductDto: UpdateProductDto,
    files: Express.Multer.File[],
    removeImages?: string[],
    primaryImageId?: string,
    primaryNewImage?: boolean,
  ) {
    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const product = await queryRunner.manager.findOne(Product, {
        where: { id },
        relations: ['variants', 'images'],
      });

      if (!product) {
        throw new NotFoundException(
          apiError(ErrorCode.PRODUCT_NOT_FOUND, { id }),
        );
      }

      if (updateProductDto.categoryId) {
        const category = await queryRunner.manager.findOne(Category, {
          where: { id: updateProductDto.categoryId },
        });
        if (!category) {
          throw new NotFoundException(
            apiError(ErrorCode.PRODUCT_CATEGORY_NOT_FOUND, {
              id: updateProductDto.categoryId,
            }),
          );
        }
        product.category = category;
      }

      if (updateProductDto.name !== undefined) {
        product.name = updateProductDto.name;
      }
      if (updateProductDto.description !== undefined) {
        product.description = updateProductDto.description;
      }
      if (updateProductDto.isActive !== undefined) {
        product.isActive = updateProductDto.isActive;
      }
      if (updateProductDto.discountPercent !== undefined) {
        product.discountPercent = updateProductDto.discountPercent;
      }

      await queryRunner.manager.save(Product, product);
      await this._translationService.save(
        'product',
        product.id,
        updateProductDto.translations,
        queryRunner.manager.getRepository(ContentTranslation),
      );

      if (updateProductDto.variants?.length) {
        const incoming = updateProductDto.variants;
        const existingVariants = [...product.variants];

        const matchedExisting = new Set<string>();
        const matchedIncoming = new Set<number>();

        for (let i = 0; i < incoming.length; i++) {
          const v = incoming[i];
          const match = existingVariants.find(
            (e) =>
              !matchedExisting.has(e.id) &&
              ((e.sku && v.sku && e.sku === v.sku) ||
                (!e.sku && !v.sku && e.size === v.size)),
          );
          if (match) {
            matchedExisting.add(match.id);
            matchedIncoming.add(i);
            match.size = v.size;
            match.price = v.price;
            // Existing variants keep their stock: it is owned by the stock
            // ledger and only changes through the Stock page.
            match.sku = v.sku;
            match.weightGrams = v.weightGrams ?? 0;
            match.order = i;
          }
        }

        const toRemove = existingVariants.filter(
          (e) => !matchedExisting.has(e.id),
        );
        if (toRemove.length) {
          await queryRunner.manager.softRemove(ProductVariant, toRemove);
        }

        for (let i = 0; i < incoming.length; i++) {
          if (!matchedIncoming.has(i)) {
            const v = incoming[i];
            const variant = queryRunner.manager.create(ProductVariant, {
              size: v.size,
              price: v.price,
              stock: 0,
              sku: v.sku,
              weightGrams: v.weightGrams ?? 0,
              order: i,
              product: product,
            });
            await queryRunner.manager.save(ProductVariant, variant);
          }
        }

        if (matchedExisting.size > 0) {
          const toUpdate = existingVariants.filter((e) =>
            matchedExisting.has(e.id),
          );
          await queryRunner.manager.save(ProductVariant, toUpdate);
        }
      }

      if (removeImages?.length) {
        const imagesToRemove = product.images.filter((img) =>
          removeImages.includes(img.id),
        );
        if (imagesToRemove.length) {
          for (const image of imagesToRemove) {
            const filePath = join(process.cwd(), image.url);
            if (existsSync(filePath)) {
              unlinkSync(filePath);
            }
          }
          await queryRunner.manager.remove(ProductImage, imagesToRemove);
          product.images = product.images.filter(
            (img) => !removeImages.includes(img.id),
          );
        }
      }

      if (primaryImageId) {
        for (const img of product.images) {
          img.isPrimary = img.id === primaryImageId;
        }
        await queryRunner.manager.save(ProductImage, product.images);
      }

      if (files?.length) {
        if (primaryNewImage) {
          for (const img of product.images) {
            img.isPrimary = false;
          }
          await queryRunner.manager.save(ProductImage, product.images);
        }

        await Promise.all(files.map((file) => processProductImage(file.path)));

        const images = files.map((file, index) =>
          queryRunner.manager.create(ProductImage, {
            url: `/uploads/${file.filename}`,
            alt: file.originalname,
            isPrimary: primaryNewImage && index === 0,
            product: product,
          }),
        );
        await queryRunner.manager.save(ProductImage, images);
      }

      await queryRunner.commitTransaction();

      return {
        message: 'Product updated successfully.',
        HttpStatus: HttpStatus.OK,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new InternalServerErrorException(
        apiError(ErrorCode.PRODUCT_UPDATE_FAILED),
      );
    } finally {
      await queryRunner.release();
    }
  }

  async findAllProducts(query: ProductQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const qb = this._productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.variants', 'variant')
      .leftJoinAndSelect('product.images', 'image')
      .leftJoinAndSelect('product.category', 'category')
      .addSelect(
        'COALESCE((SELECT AVG(r.rating) FROM tb_product_ratings r WHERE r.product_id = product.id), 0)',
        '_avg_rating',
      )
      .addSelect(
        'COALESCE((SELECT COUNT(*) FROM tb_product_ratings r WHERE r.product_id = product.id), 0)',
        '_rating_count',
      )
      .andWhere('product.isActive = :isActive', { isActive: true });

    if (query.search) {
      qb.andWhere('product.name ILIKE :search', {
        search: `%${query.search}%`,
      });
    }

    if (query.minPrice) {
      qb.andWhere('variant.price >= :minPrice', {
        minPrice: Number(query.minPrice),
      });
    }

    if (query.maxPrice) {
      qb.andWhere('variant.price <= :maxPrice', {
        maxPrice: Number(query.maxPrice),
      });
    }

    if (query.categoryId) {
      qb.andWhere('category.id = :categoryId', {
        categoryId: query.categoryId,
      });
    }

    const raw = await qb
      .skip(skip)
      .take(limit)
      .orderBy('product.createdAt', 'DESC')
      .addOrderBy('variant.order', 'ASC')
      .getRawAndEntities();

    const countQb = this._productRepo
      .createQueryBuilder('product')
      .leftJoin('product.variants', 'variant')
      .leftJoin('product.category', 'category')
      .andWhere('product.isActive = :isActive', { isActive: true });

    if (query.search) {
      countQb.andWhere('product.name ILIKE :search', {
        search: `%${query.search}%`,
      });
    }
    if (query.minPrice) {
      countQb.andWhere('variant.price >= :minPrice', {
        minPrice: Number(query.minPrice),
      });
    }
    if (query.maxPrice) {
      countQb.andWhere('variant.price <= :maxPrice', {
        maxPrice: Number(query.maxPrice),
      });
    }
    if (query.categoryId) {
      countQb.andWhere('category.id = :categoryId', {
        categoryId: query.categoryId,
      });
    }

    const total = await countQb.getCount();

    const data = await this.attachProductTranslations(
      this.attachRatings(raw.entities, raw.raw),
    );

    const formattedData = formatProductImages(data);

    return {
      message: 'Products retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data: formattedData,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findAllProductsAdmin(query: ProductQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const qb = this._productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.variants', 'variant')
      .leftJoinAndSelect('product.images', 'image')
      .leftJoinAndSelect('product.category', 'category')
      .addSelect(
        'COALESCE((SELECT AVG(r.rating) FROM tb_product_ratings r WHERE r.product_id = product.id), 0)',
        '_avg_rating',
      )
      .addSelect(
        'COALESCE((SELECT COUNT(*) FROM tb_product_ratings r WHERE r.product_id = product.id), 0)',
        '_rating_count',
      );

    if (query.search) {
      qb.andWhere('product.name ILIKE :search', {
        search: `%${query.search}%`,
      });
    }

    if (query.isActive !== undefined) {
      qb.andWhere('product.isActive = :isActive', {
        isActive: query.isActive,
      });
    }

    if (query.minPrice) {
      qb.andWhere('variant.price >= :minPrice', {
        minPrice: Number(query.minPrice),
      });
    }

    if (query.maxPrice) {
      qb.andWhere('variant.price <= :maxPrice', {
        maxPrice: Number(query.maxPrice),
      });
    }

    if (query.categoryId) {
      qb.andWhere('category.id = :categoryId', {
        categoryId: query.categoryId,
      });
    }

    const raw = await qb
      .skip(skip)
      .take(limit)
      .orderBy('product.createdAt', 'DESC')
      .addOrderBy('variant.order', 'ASC')
      .getRawAndEntities();

    const countQb = this._productRepo
      .createQueryBuilder('product')
      .leftJoin('product.variants', 'variant')
      .leftJoin('product.category', 'category');

    if (query.search) {
      countQb.andWhere('product.name ILIKE :search', {
        search: `%${query.search}%`,
      });
    }
    if (query.isActive !== undefined) {
      countQb.andWhere('product.isActive = :isActive', {
        isActive: query.isActive,
      });
    }
    if (query.minPrice) {
      countQb.andWhere('variant.price >= :minPrice', {
        minPrice: Number(query.minPrice),
      });
    }
    if (query.maxPrice) {
      countQb.andWhere('variant.price <= :maxPrice', {
        maxPrice: Number(query.maxPrice),
      });
    }
    if (query.categoryId) {
      countQb.andWhere('category.id = :categoryId', {
        categoryId: query.categoryId,
      });
    }

    const total = await countQb.getCount();

    const data = await this.attachProductTranslations(
      this.attachRatings(raw.entities, raw.raw),
    );

    const formattedData = formatProductImages(data);

    return {
      message: 'Products retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data: formattedData,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async rateProduct(id: string, rateProductDto: RateProductDto, user: Users) {
    const product = await this._productRepo.findOne({ where: { id } });
    if (!product) {
      throw new NotFoundException(
        apiError(ErrorCode.PRODUCT_NOT_FOUND, { id }),
      );
    }

    const existingRating = await this._ratingRepo.findOne({
      where: { product: { id }, user: { id: user.id } },
    });

    if (existingRating) {
      existingRating.rating = rateProductDto.rating;
      await this._ratingRepo.save(existingRating);
    } else {
      const rating = this._ratingRepo.create({
        rating: rateProductDto.rating,
        product,
        user: { id: user.id },
      });
      await this._ratingRepo.save(rating);
    }

    const stats = await this._ratingRepo
      .createQueryBuilder('r')
      .select('AVG(r.rating)', 'avg')
      .addSelect('COUNT(*)', 'count')
      .where('r.product_id = :id', { id })
      .getRawOne<{ avg: string | null; count: string }>();

    product.rating = Math.round(Number(stats?.avg ?? 0) * 100) / 100;
    product.ratingCount = Number(stats?.count ?? 0);
    await this._productRepo.save(product);

    return {
      message: 'Product rated successfully.',
      HttpStatus: HttpStatus.OK,
    };
  }

  async findPopularProducts() {
    const data = await this._productRepo
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.variants', 'variant')
      .leftJoinAndSelect('product.images', 'image')
      .leftJoinAndSelect('product.category', 'category')
      .addSelect(
        'COALESCE((SELECT AVG(r.rating) FROM tb_product_ratings r WHERE r.product_id = product.id), 0)',
        '_avg_rating',
      )
      .addSelect(
        'COALESCE((SELECT COUNT(*) FROM tb_product_ratings r WHERE r.product_id = product.id), 0)',
        '_rating_count',
      )
      .andWhere(
        `COALESCE((SELECT AVG(r.rating) FROM tb_product_ratings r WHERE r.product_id = product.id), 0) >= :minRating`,
        { minRating: 4.0 },
      )
      .andWhere('product.isActive = :isActive', { isActive: true })
      .orderBy('_avg_rating', 'DESC')
      .addOrderBy('_rating_count', 'DESC')
      .addOrderBy('variant.order', 'ASC')
      .take(8)
      .getRawAndEntities();

    const products = await this.attachProductTranslations(
      this.attachRatings(data.entities, data.raw),
    );

    const formattedData = formatProductImages(products);

    return {
      message: 'Popular products retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data: formattedData,
    };
  }

  async removeProduct(id: string) {
    const product = await this._productRepo.findOne({
      where: { id },
      relations: ['images'],
    });

    if (!product) {
      throw new NotFoundException(
        apiError(ErrorCode.PRODUCT_NOT_FOUND, { id }),
      );
    }

    if (product.images?.length) {
      for (const image of product.images) {
        const filePath = join(process.cwd(), image.url);
        if (existsSync(filePath)) {
          unlinkSync(filePath);
        }
      }
    }

    await this._productRepo.softRemove(product);
    await this._translationService.remove('product', id);

    return {
      message: 'Product deleted successfully.',
      HttpStatus: HttpStatus.OK,
    };
  }
}
