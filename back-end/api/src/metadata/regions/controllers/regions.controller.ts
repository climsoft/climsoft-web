import { Controller, Delete, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { Admin } from 'src/user/decorators/admin.decorator';
import { RegionsService } from '../services/regions.service'; 
import { ViewRegionQueryDTO } from '../dtos/view-region-query.dto';

@Controller('regions')
export class RegionsController {
  constructor(
    private readonly regionsService: RegionsService) {
  }

  @Get()
  find(@Query() viewRegionQueryDto: ViewRegionQueryDTO) {
    return this.regionsService.find(viewRegionQueryDto);
  }

  @Get('id/:id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.regionsService.findOne(id);
  }

  @Get('count')
  count(@Query() viewRegionQueryDto: ViewRegionQueryDTO) {
    return this.regionsService.count(viewRegionQueryDto);
  }

  @Admin()
  @Delete()
  async deleteAll() {
    return this.regionsService.deleteAll();
  }

}
