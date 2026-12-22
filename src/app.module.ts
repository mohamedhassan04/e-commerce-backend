import { Module } from '@nestjs/common';
import { SentryModule } from '@sentry/nestjs/setup';
import { AllModules } from './shared/modules';
import { APP_GUARD } from '@nestjs/core';
import { configService } from './config/config.service';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { MailerModule } from '@nestjs-modules/mailer';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ContentTranslationModule } from './shared/node/content-translation.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true, // Makes the config available globally
      envFilePath: '.env', // Specify the .env file path
    }),
    TypeOrmModule.forRoot(configService.getTypeOrmConfig()),
    MailerModule.forRoot(configService.smtpEmailConfig()),
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot(configService.getThrottlerConfig()),
    ...AllModules,
    ContentTranslationModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
