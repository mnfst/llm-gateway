import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { CreateAdminDto } from './dto/create-admin.dto';
import { SetupService } from './setup.service';

@Controller('api/v1/setup')
export class SetupController {
  constructor(private readonly setupService: SetupService) {}

  @Public()
  @Get('status')
  async getStatus(): Promise<{
    needsSetup: boolean;
    socialProviders: string[];
    isSelfHosted: boolean;
    ollamaAvailable: boolean;
    localLlmHost: string;
    emailConfigured: boolean;
    mcpEnabled: boolean;
    signupsEnabled: boolean;
  }> {
    const selfHosted = this.setupService.isSelfHosted();
    // Not awaited: the login page waits for this response, and an Ollama host
    // that drops packets would hold it for the whole probe timeout.
    if (selfHosted) this.setupService.refreshOllamaAvailability();
    const needsSetup = await this.setupService.needsSetup();
    return {
      needsSetup,
      socialProviders: this.setupService.getEnabledSocialProviders(),
      isSelfHosted: selfHosted,
      ollamaAvailable: selfHosted && this.setupService.lastKnownOllamaAvailable(),
      localLlmHost: this.setupService.getLocalLlmHost(),
      emailConfigured: this.setupService.isEmailConfigured(),
      mcpEnabled: this.setupService.isMcpEnabled(),
      signupsEnabled: this.setupService.isSignupsEnabled(),
    };
  }

  @Public()
  @Post('admin')
  @HttpCode(HttpStatus.CREATED)
  async createAdmin(@Body() dto: CreateAdminDto): Promise<{ ok: true }> {
    await this.setupService.createFirstAdmin(dto);
    return { ok: true };
  }
}
