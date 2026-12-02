import {
  BadRequestException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { PromoPopup } from './entities/promo-popup.entity';
import { CreatePromoPopupDto } from './dto/create-promo-popup.dto';
import { UpdatePromoPopupDto } from './dto/update-promo-popup.dto';
import { formatImageUrl } from 'src/shared/utils/utils';
import { processHeroImage } from 'src/shared/sharp/image-processing';
import { parseTranslations } from 'src/shared/utils/translations';
import { ContentTranslationService } from 'src/shared/node/content-translation.service';
import { ContentTranslation } from 'src/shared/node/content-translation.entity';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';

@Injectable()
export class PromoPopupService {
  constructor(
    @InjectRepository(PromoPopup)
    private readonly _promoRepo: Repository<PromoPopup>,
    private readonly _dataSource: DataSource,
    private readonly _translationService: ContentTranslationService,
  ) {}

  private format(promo: (PromoPopup & { translations?: Record<string, Record<string, string | null>> }) | null) {
    return promo
      ? {
          ...promo,
          imageUrl: promo.imageUrl ? formatImageUrl(promo.imageUrl) : null,
        }
      : null;
  }

  async getActivePromo() {
    const promo = await this._promoRepo.findOne({
      where: { isActive: true },
      order: { createdAt: 'ASC' },
    });
    const [translated] = await this._translationService.attach('promo-popup', promo ? [promo] : []);

    return {
      message: 'Promo popup retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data: this.format(translated ?? null),
    };
  }

  async getAdminPromo() {
    const [promo] = await this._promoRepo.find({
      order: { createdAt: 'ASC' },
      take: 1,
    });
    const [translated] = await this._translationService.attach('promo-popup', promo ? [promo] : []);

    return {
      message: 'Promo popup retrieved successfully.',
      HttpStatus: HttpStatus.OK,
      data: this.format(translated ?? null),
    };
  }

  async createPromo(
    createPromoPopupDto: CreatePromoPopupDto,
    file?: Express.Multer.File,
  ) {
    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const existingRows = await queryRunner.manager.find(PromoPopup, {
        order: { createdAt: 'ASC' },
        take: 1,
      });
      const existing = existingRows[0] ?? null;

      let promo: PromoPopup;
      let imageUrl = existing?.imageUrl ?? null;

      if (file) {
        if (existing?.imageUrl) {
          const oldPath = join(process.cwd(), existing.imageUrl);
          if (existsSync(oldPath)) {
            unlinkSync(oldPath);
          }
        }
        await processHeroImage(file.path);
        imageUrl = `/uploads/${file.filename}`;
      }

      if (existing) {
        promo = existing;
        promo.title = createPromoPopupDto.title ?? promo.title;
        promo.description =
          createPromoPopupDto.description ?? promo.description;
        promo.linkUrl = createPromoPopupDto.linkUrl ?? promo.linkUrl;
        promo.isActive = createPromoPopupDto.isActive ?? promo.isActive;
        promo.imageUrl = imageUrl;
      } else {
        if (!imageUrl) {
          throw new BadRequestException(
            apiError(ErrorCode.PROMO_POPUP_IMAGE_REQUIRED),
          );
        }
        promo = queryRunner.manager.create(PromoPopup, {
          title: createPromoPopupDto.title ?? null,
          description: createPromoPopupDto.description ?? null,
          linkUrl: createPromoPopupDto.linkUrl ?? null,
          isActive: createPromoPopupDto.isActive ?? true,
          imageUrl,
        });
      }

      await queryRunner.manager.save(PromoPopup, promo);
      await this._translationService.save(
        'promo-popup', promo.id, parseTranslations(createPromoPopupDto.translations) ?? {},
        queryRunner.manager.getRepository(ContentTranslation),
      );
      await queryRunner.commitTransaction();

      return {
        message: existing
          ? 'Promo popup updated successfully.'
          : 'Promo popup created successfully.',
        HttpStatus: existing ? HttpStatus.OK : HttpStatus.CREATED,
        data: this.format(promo),
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new InternalServerErrorException(
        apiError(ErrorCode.PROMO_POPUP_SAVE_FAILED),
      );
    } finally {
      await queryRunner.release();
    }
  }

  async updatePromo(
    updatePromoPopupDto: UpdatePromoPopupDto,
    file?: Express.Multer.File,
  ) {
    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const promoRows = await queryRunner.manager.find(PromoPopup, {
        order: { createdAt: 'ASC' },
        take: 1,
      });
      const promo = promoRows[0];

      if (!promo) {
        throw new NotFoundException(apiError(ErrorCode.PROMO_POPUP_NOT_FOUND));
      }

      if (file) {
        if (promo.imageUrl) {
          const oldPath = join(process.cwd(), promo.imageUrl);
          if (existsSync(oldPath)) {
            unlinkSync(oldPath);
          }
        }
        await processHeroImage(file.path);
        promo.imageUrl = `/uploads/${file.filename}`;
      }

      if (updatePromoPopupDto.title !== undefined) {
        promo.title = updatePromoPopupDto.title || null;
      }
      if (updatePromoPopupDto.description !== undefined) {
        promo.description = updatePromoPopupDto.description || null;
      }
      if (updatePromoPopupDto.linkUrl !== undefined) {
        promo.linkUrl = updatePromoPopupDto.linkUrl || null;
      }
      if (updatePromoPopupDto.isActive !== undefined) {
        promo.isActive = updatePromoPopupDto.isActive;
      }

      await queryRunner.manager.save(PromoPopup, promo);
      await this._translationService.save(
        'promo-popup', promo.id, parseTranslations(updatePromoPopupDto.translations),
        queryRunner.manager.getRepository(ContentTranslation),
      );
      await queryRunner.commitTransaction();

      return {
        message: 'Promo popup updated successfully.',
        HttpStatus: HttpStatus.OK,
        data: this.format(promo),
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new InternalServerErrorException(
        apiError(ErrorCode.PROMO_POPUP_UPDATE_FAILED),
      );
    } finally {
      await queryRunner.release();
    }
  }

  async deletePromo() {
    const queryRunner = this._dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const promoRows = await queryRunner.manager.find(PromoPopup, {
        order: { createdAt: 'ASC' },
        take: 1,
      });
      const promo = promoRows[0];

      if (!promo) {
        throw new NotFoundException(apiError(ErrorCode.PROMO_POPUP_NOT_FOUND));
      }

      if (promo.imageUrl) {
        const filePath = join(process.cwd(), promo.imageUrl);
        if (existsSync(filePath)) {
          unlinkSync(filePath);
        }
      }

      await queryRunner.manager.remove(PromoPopup, promo);
      await queryRunner.manager.getRepository(ContentTranslation).delete({ contentType: 'promo-popup', contentId: promo.id });
      await queryRunner.commitTransaction();

      return {
        message: 'Promo popup deleted successfully.',
        HttpStatus: HttpStatus.OK,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new InternalServerErrorException(
        apiError(ErrorCode.PROMO_POPUP_DELETE_FAILED),
      );
    } finally {
      await queryRunner.release();
    }
  }
}
