import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsNumberString, IsOptional, IsString, IsUUID } from 'class-validator';
import { RecurrenceDefault } from '../service-catalog.entity';
import { WORK_CATEGORIES, WorkCategory } from '../work-category';

export class CreateServiceCatalogDto {
  @ApiProperty()
  @IsString()
  code!: string;

  @ApiProperty()
  @IsString()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultWorkflowId?: string;

  @ApiPropertyOptional({ description: 'Default billing amount in paise' })
  @IsOptional()
  @IsString()
  defaultBillingAmount?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultTeamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultAssigneeStrategy?: string;

  @ApiPropertyOptional({ enum: RecurrenceDefault })
  @IsOptional()
  @IsEnum(RecurrenceDefault)
  recurrenceDefault?: RecurrenceDefault;

  @ApiPropertyOptional({ description: 'HSN/SAC code for invoicing' })
  @IsOptional()
  @IsString()
  hsnSac?: string;

  @ApiPropertyOptional({ description: 'Default GST rate %' })
  @IsOptional()
  @IsNumberString()
  defaultGstRate?: string;

  @ApiPropertyOptional({ description: 'Default hourly rate in paise (used to compute revenue from time logs)' })
  @IsOptional()
  @IsNumberString()
  defaultHourlyRate?: string;

  @ApiPropertyOptional({ enum: WORK_CATEGORIES, description: 'Line of work this service belongs to (groups the Work Tracker)' })
  @IsOptional()
  @IsIn(WORK_CATEGORIES)
  workCategory?: WorkCategory;
}
