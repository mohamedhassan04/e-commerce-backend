import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  Post,
  Request,
  Response,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationService } from './auth.service';
import { LocalAuthGuard } from './guards/local-auth.guard';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response as Res } from 'express';
import { LoginUserDto } from '../users/dto/login-user.dto';
import { CreateUserDto } from '../users/dto/create-user.dto';
import { ConfigService } from '@nestjs/config';
import { OptionalJwtAuthGuard } from './guards/optional-jwt-auth.guard';
import { Throttle } from '@nestjs/throttler';
import { apiError, ErrorCode } from 'src/shared/errors/error-codes';

@ApiTags('Authentication')
@Controller('auth')
export class AuthenticationController {
  constructor(
    private authService: AuthenticationService,
    private configService: ConfigService,
  ) {}

  //@Method POST
  //@desc Login user
  //@Path: /login
  @ApiOperation({ summary: 'Login user' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'User Logged Successfully.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid credentials.',
  })
  @ApiBody({ type: LoginUserDto })
  @UseGuards(LocalAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } }) // 10 per minute for login
  @Post('login')
  async login(
    @Request() req,
    @Body() loginUserDto: LoginUserDto,
    @Response() res: Res,
  ) {
    try {
      const { accessToken } = await this.authService.login(
        req.user,
        loginUserDto,
      );

      res.cookie('access_token', accessToken, {
        httpOnly: true,
        secure: this.configService.get<string>('NODE_ENV') === 'production',
        sameSite: 'lax',
        maxAge: this.configService.get<number>('JWT_EXPIRATION_MS', 3600000),
      });

      return res.status(HttpStatus.OK).json({
        success: true,
        message: 'Login successful',
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException(
        apiError(ErrorCode.AUTH_LOGIN_FAILED),
      );
    }
  }

  //@Method POST
  //@desc Register a new user
  //@Path: /register
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'User registered successfully.',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Email already in use.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  @ApiBody({ type: CreateUserDto })
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // 5 per minute for register
  @Post('register')
  async register(@Body() createUserDto: CreateUserDto) {
    return await this.authService.register(createUserDto);
  }

  //@Method GET
  //@desc Get current authenticated user
  //@Path: /current
  @ApiOperation({ summary: 'Current user' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns the current user, or null for an anonymous visitor.',
  })
  @UseGuards(OptionalJwtAuthGuard)
  @Get('current')
  async current(@Request() req: any) {
    return {
      status: HttpStatus.OK,
      success: {
        user: req.user,
      },
    };
  }

  //@Method POST
  //@desc Logout user and clear cookie
  //@Path: /logout
  @ApiOperation({ summary: 'Logout user' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Logout User Successfully.',
  })
  @Post('logout')
  async logout(@Response() res: Res) {
    res.clearCookie('access_token', {
      httpOnly: true,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
    });
    res.status(HttpStatus.OK).json({
      success: true,
      message: 'Logged out successfully',
    });
  }
}
