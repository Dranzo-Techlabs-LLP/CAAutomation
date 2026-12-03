import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { RequestUser } from '../common/types/request-user';
import { DashboardsService } from './dashboards.service';

@ApiTags('Dashboards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly dashboardsService: DashboardsService) {}

  @Get('partner')
  @Permissions('dashboard.partner')
  partner(@CurrentUser() user: RequestUser) {
    return this.dashboardsService.partner(user.firmId);
  }

  @Get('manager')
  @Permissions('dashboard.manager')
  manager(@CurrentUser() user: RequestUser) {
    return this.dashboardsService.manager(user.firmId);
  }

  @Get('associate')
  @Permissions('dashboard.associate')
  associate(@CurrentUser() user: RequestUser) {
    return this.dashboardsService.associate(user.firmId, user.id);
  }

  @Get('work-overview')
  @Permissions('task.view')
  @ApiQuery({ name: 'tzOffset', required: false, description: 'Minutes east of UTC for day boundaries (default 330, India)' })
  workOverview(@CurrentUser() user: RequestUser, @Query('tzOffset') tzOffset?: string) {
    const parsed = Number(tzOffset);
    const tzOffsetMinutes = tzOffset !== undefined && Number.isInteger(parsed) && parsed >= -720 && parsed <= 840 ? parsed : 330;
    const restrictToUserId = user.permissions.includes('task.view_all') ? null : user.id;
    return this.dashboardsService.workOverview(user.firmId, { restrictToUserId, tzOffsetMinutes });
  }

  @Get('compliance-calendar')
  @Permissions('dashboard.compliance_calendar')
  complianceCalendar(@CurrentUser() user: RequestUser) {
    const restrictToUserId = user.permissions.includes('calendar.view_all') ? null : user.id;
    return this.dashboardsService.complianceCalendar(user.firmId, { restrictToUserId });
  }
}
