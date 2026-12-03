import { Body, Controller, Delete, MaxFileSizeValidator, Param, ParseFilePipe, ParseUUIDPipe, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { AuthUtil } from 'src/user/services/auth.util';
import { Admin } from 'src/user/decorators/admin.decorator';
import { RegionImportService } from '../services/region-import.service';
import { RegionImportLayerDto, RegionImportOptionsDto } from '../dtos/region-import.dto';

/**
 * Region import: upload a GeoJSON or zipped shapefile for a preview, analyse
 * it with the user's choices, then commit or cancel.
 */
@Admin()
@Controller('regions/import')
export class RegionImportController {
    constructor(private readonly regionImportService: RegionImportService) { }

    @Post()
    @UseInterceptors(FileInterceptor('file'))
    public preview(
        @UploadedFile(new ParseFilePipe({
            validators: [
                // No type validator: browsers report .geojson and .zip under
                // several MIME types, so the reader detects the format from the content.
                new MaxFileSizeValidator({ maxSize: 1024 * 1024 * 250 }), // 250MB
            ],
        })) file: Express.Multer.File,
    ) {
        return this.regionImportService.preview(file);
    }

    /** Reads a file into one merged boundary for the Climsoft boundary setting. Saves nothing. */
    @Post('boundary')
    @UseInterceptors(FileInterceptor('file'))
    public readBoundary(
        @UploadedFile(new ParseFilePipe({
            validators: [new MaxFileSizeValidator({ maxSize: 1024 * 1024 * 250 })], // 250MB, as for an import
        })) file: Express.Multer.File,
    ) {
        return this.regionImportService.readBoundary(file);
    }

    /** For a .zip holding several shapefiles or GeoJSON files: preview another one of them. */
    @Post(':operationId/layer')
    public selectLayer(
        @Param('operationId', ParseUUIDPipe) operationId: string,
        @Body() dto: RegionImportLayerDto,
    ) {
        return this.regionImportService.selectLayer(operationId, dto.layer);
    }

    @Post(':operationId/analyse')
    public analyse(
        @Param('operationId', ParseUUIDPipe) operationId: string,
        @Body() options: RegionImportOptionsDto,
    ) {
        return this.regionImportService.analyse(operationId, options);
    }

    @Post(':operationId/commit')
    public commit(
        @Req() request: Request,
        @Param('operationId', ParseUUIDPipe) operationId: string,
        @Body() options: RegionImportOptionsDto,
    ) {
        return this.regionImportService.commit(operationId, options, AuthUtil.getLoggedInUserId(request));
    }

    @Delete(':operationId')
    public cancel(@Param('operationId', ParseUUIDPipe) operationId: string) {
        return this.regionImportService.cancel(operationId);
    }
}
