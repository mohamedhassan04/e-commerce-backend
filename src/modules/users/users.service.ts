import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { CreateUserDto } from './dto/create-user.dto';
import { CreateAddressDto } from './dto/create-address.dto';
import { CreatePhoneNumberDto } from './dto/create-phone-number.dto';
import { UpdateAddressDto } from './dto/update-address.dto';
import { UpdatePhoneNumberDto } from './dto/update-phone-number.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Users } from './entities/user.entity';
import { DataSource, Not, Repository } from 'typeorm';
import { Address } from './entities/address.entity';
import { PhoneNumber } from './entities/phone-number.entity';
import { generateResetCode } from 'src/shared/utils/utils';
import { EmailService } from 'src/shared/send-mail/mail.service';
import { UserQueryDto } from 'src/shared/dto/pagination-query.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from './legal-consent.constants';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';
import { normalizeCzechCity } from 'src/shared/utils/czech-city';
import { normalizeCzechPhone } from 'src/shared/utils/czech-phone';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(Users) private readonly _userRepo: Repository<Users>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
  ) {}

  // @desc Register a new user
  // @route POST /auth/register
  async register(createUserDto: CreateUserDto) {
    try {
      if (!createUserDto.termsAccepted || !createUserDto.privacyAccepted) {
        throw new BadRequestException(
          apiError(ErrorCode.USER_TERMS_REQUIRED),
        );
      }

      const existingUser = await this._userRepo.findOne({
        where: { email: createUserDto.email },
      });
      if (existingUser) {
        throw new ConflictException(
          apiError(ErrorCode.USER_EMAIL_ALREADY_USED),
        );
      }

      const salt = await bcrypt.genSalt(12);
      const hashedPassword = await bcrypt.hash(createUserDto.password, salt);

      const acceptedAt = new Date();
      const user = this._userRepo.create({
        firstName: createUserDto.firstName,
        lastName: createUserDto.lastName,
        email: createUserDto.email,
        password: hashedPassword,
        termsAcceptedAt: acceptedAt,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyAcceptedAt: acceptedAt,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });

      await this._userRepo.save(user);

      const verificationCode = generateResetCode(10);
      const expiry = new Date();
      expiry.setMinutes(expiry.getMinutes() + 30);

      user.verificationCode = verificationCode;
      user.verificationCodeExpiry = expiry;
      await this._userRepo.save(user);

      await this.emailService.sendEmailCreateUserAccount(
        createUserDto.email,
        verificationCode,
        createUserDto.language ?? 'en',
      );

      return {
        message:
          'Compte créé avec succés. Un email de vérification a été envoyé.',
        HttpStatus: HttpStatus.CREATED,
      };
    } catch (error) {
      console.log(error);
    }
  }

  // @desc Get a user by email
  // @route GET /users/get-user-by-email
  async findOneUser(email: string) {
    return await this._userRepo.findOne({
      where: { email },
      relations: ['addresses', 'phoneNumbers'],
    });
  }

  // @desc Get a user by ID
  // @route GET /users/:id
  async findUserById(id: string) {
    const user = await this._userRepo.findOne({
      where: { id: id },
      relations: ['addresses', 'phoneNumbers'],
    });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }
    delete user.password;

    return user;
  }

  // @desc Get addresses and phone numbers of connected user
  // @route GET /users/me/addresses-and-phones
  async getAddressesAndPhones(userId: string) {
    const user = await this._userRepo.findOne({
      where: { id: userId },
    });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    const addresses = await this.dataSource.manager.find(Address, {
      where: { user: { id: userId } },
      order: { createdAt: 'ASC' },
    });

    const phoneNumbers = await this.dataSource.manager.find(PhoneNumber, {
      where: { user: { id: userId } },
      order: { createdAt: 'ASC' },
    });

    return {
      message: 'Addresses and phone numbers retrieved successfully.',
      data: { addresses, phoneNumbers },
    };
  }

  // @desc Add addresses to connected user
  // @route PUT /users/addresses
  async addAddresses(userId: string, addresses: CreateAddressDto[]) {
    const user = await this._userRepo.findOne({
      where: { id: userId },
      relations: ['addresses'],
    });
    if (!user) {
      throw new ConflictException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    const hasDefault = addresses.some((a) => a.isDefault);
    if (hasDefault) {
      await this.dataSource.manager.update(
        Address,
        { user: { id: userId }, isDefault: true },
        { isDefault: false },
      );
    }

    const addressEntities = addresses.map((addr) =>
      this.dataSource.manager.create(Address, {
        ...addr,
        city: normalizeCzechCity(addr.city),
        user,
      }),
    );

    await this.dataSource.manager.save(addressEntities);

    return {
      message: 'Adresses ajoutées avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Update an address of connected user
  // @route PATCH /users/addresses/:addressId
  async updateAddress(
    userId: string,
    addressId: string,
    dto: UpdateAddressDto,
  ) {
    const address = await this.dataSource.manager.findOne(Address, {
      where: { id: addressId, user: { id: userId } },
    });
    if (!address) {
      throw new NotFoundException(apiError(ErrorCode.ADDRESS_NOT_FOUND));
    }

    if (dto.isDefault === true) {
      await this.dataSource.manager.update(
        Address,
        { user: { id: userId }, isDefault: true, id: Not(addressId) },
        { isDefault: false },
      );
    }

    Object.assign(address, dto);
    if (dto.city !== undefined) {
      address.city = normalizeCzechCity(dto.city);
    }
    await this.dataSource.manager.save(address);

    return {
      message: 'Adresse mise à jour avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Add phone numbers to connected user
  // @route PUT /users/phone-numbers
  async addPhoneNumbers(userId: string, phoneNumbers: CreatePhoneNumberDto[]) {
    const user = await this._userRepo.findOne({
      where: { id: userId },
      relations: ['phoneNumbers'],
    });
    if (!user) {
      throw new ConflictException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    const hasDefault = phoneNumbers.some((p) => p.isDefault);
    if (hasDefault) {
      await this.dataSource.manager.update(
        PhoneNumber,
        { user: { id: userId }, isDefault: true },
        { isDefault: false },
      );
    }

    const phoneEntities = phoneNumbers.map((phone) =>
      this.dataSource.manager.create(PhoneNumber, {
        ...phone,
        phoneNumber:
          normalizeCzechPhone(phone.phoneNumber) ?? phone.phoneNumber,
        user,
      }),
    );

    await this.dataSource.manager.save(phoneEntities);

    return {
      message: 'Numéros de téléphone ajoutés avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Update a phone number of connected user
  // @route PATCH /users/phone-numbers/:phoneId
  async updatePhoneNumber(
    userId: string,
    phoneId: string,
    dto: UpdatePhoneNumberDto,
  ) {
    const phone = await this.dataSource.manager.findOne(PhoneNumber, {
      where: { id: phoneId, user: { id: userId } },
    });
    if (!phone) {
      throw new NotFoundException(apiError(ErrorCode.PHONE_NOT_FOUND));
    }

    if (dto.isDefault === true) {
      await this.dataSource.manager.update(
        PhoneNumber,
        { user: { id: userId }, isDefault: true, id: Not(phoneId) },
        { isDefault: false },
      );
    }

    Object.assign(phone, dto);
    if (dto.phoneNumber !== undefined) {
      phone.phoneNumber =
        normalizeCzechPhone(dto.phoneNumber) ?? dto.phoneNumber;
    }
    await this.dataSource.manager.save(phone);

    return {
      message: 'Numéro de téléphone mis à jour avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Verify account with verification code
  // @route POST /users/verify-account
  async verifyAccount(email: string, verificationCode: string) {
    const user = await this._userRepo.findOne({ where: { email } });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    if (user.isVerified) {
      throw new BadRequestException(apiError(ErrorCode.USER_ALREADY_VERIFIED));
    }

    if (!user.verificationCode || !user.verificationCodeExpiry) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_VERIFICATION_CODE_MISSING),
      );
    }

    if (user.verificationCode !== verificationCode) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_VERIFICATION_CODE_INVALID),
      );
    }

    if (new Date() > user.verificationCodeExpiry) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_VERIFICATION_CODE_EXPIRED),
      );
    }

    user.isVerified = true;
    user.verificationCode = null;
    user.verificationCodeExpiry = null;
    await this._userRepo.save(user);

    return {
      message: 'Compte vérifié avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Send forgot password code
  // @route POST /users/forgot-password
  async forgotPassword(email: string, language: 'cz' | 'en' = 'en') {
    const user = await this._userRepo.findOne({ where: { email } });
    if (user) {
      const resetCode = generateResetCode(10);
      const expiry = new Date();
      expiry.setMinutes(expiry.getMinutes() + 30);

      user.resetPasswordCode = resetCode;
      user.resetPasswordCodeExpiry = expiry;
      await this._userRepo.save(user);

      await this.emailService.sendEmailForgotPassword(
        email,
        resetCode,
        language,
      );
    }

    return {
      message:
        'Si un compte est associé à cette adresse email, un code de réinitialisation a été envoyé.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Reset password with code
  // @route POST /users/reset-password
  async resetPassword(email: string, resetCode: string, newPassword: string) {
    const user = await this._userRepo.findOne({ where: { email } });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    if (!user.resetPasswordCode || !user.resetPasswordCodeExpiry) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_RESET_CODE_MISSING),
      );
    }

    if (user.resetPasswordCode !== resetCode) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_RESET_CODE_INVALID),
      );
    }

    if (new Date() > user.resetPasswordCodeExpiry) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_RESET_CODE_EXPIRED),
      );
    }

    const salt = await bcrypt.genSalt(12);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    user.password = hashedPassword;
    user.resetPasswordCode = null;
    user.resetPasswordCodeExpiry = null;
    await this._userRepo.save(user);

    return {
      message: 'Mot de passe réinitialisé avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Change password for connected user
  // @route PATCH /users/change-password
  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ) {
    const user = await this._userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    const isOldPasswordValid = await bcrypt.compare(oldPassword, user.password);
    if (!isOldPasswordValid) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_OLD_PASSWORD_INCORRECT),
      );
    }

    const salt = await bcrypt.genSalt(12);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    user.password = hashedPassword;
    await this._userRepo.save(user);

    return {
      message: 'Mot de passe changé avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Update profile (firstName, lastName) for connected user
  // @route PATCH /users/me/profile
  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const user = await this._userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    user.firstName = dto.firstName;
    user.lastName = dto.lastName;
    await this._userRepo.save(user);

    return {
      message: 'Profil mis à jour avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Delete own account (hard delete; orders preserved via SET NULL)
  // @route DELETE /users/me
  async deleteAccount(userId: string, dto: DeleteAccountDto) {
    const user = await this._userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(apiError(ErrorCode.USER_NOT_FOUND));
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.password);
    if (!isPasswordValid) {
      throw new BadRequestException(
        apiError(ErrorCode.USER_PASSWORD_INCORRECT),
      );
    }

    await this._userRepo.remove(user);

    return {
      message: 'Compte supprimé avec succés.',
      HttpStatus: HttpStatus.OK,
    };
  }

  // @desc Get all users for admin (only USER role) with filters and pagination
  // @route GET /users/admin/all
  async getAllUsersForAdmin(query: UserQueryDto) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const qb = this._userRepo
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.firstName',
        'user.lastName',
        'user.email',
        'user.role',
        'user.isActive',
        'user.isVerified',
        'user.createdAt',
        'user.termsAcceptedAt',
        'user.termsVersion',
        'user.privacyAcceptedAt',
        'user.privacyVersion',
      ])
      .where('user.role = :role', { role: 'USER' });

    if (query.email || query.fullName) {
      const emailLower = query.email ? `%${query.email.toLowerCase()}%` : null;
      const fullNameLower = query.fullName
        ? `%${query.fullName.toLowerCase()}%`
        : null;

      if (emailLower && fullNameLower) {
        qb.andWhere(
          `(LOWER(user.email) LIKE :email OR LOWER(CONCAT(user.firstName, ' ', user.lastName)) LIKE :fullName)`,
          { email: emailLower, fullName: fullNameLower },
        );
      } else if (emailLower) {
        qb.andWhere('LOWER(user.email) LIKE :email', { email: emailLower });
      } else if (fullNameLower) {
        qb.andWhere(
          "LOWER(CONCAT(user.firstName, ' ', user.lastName)) LIKE :fullName",
          { fullName: fullNameLower },
        );
      }
    }

    const [users, total] = await qb
      .orderBy('user.createdAt', 'DESC')
      .skip(skip)
      .take(limit)
      .getManyAndCount();

    return {
      data: users,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
