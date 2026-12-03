import { Component, Input } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { take } from 'rxjs';
import { ClimsoftBoundaryModel } from 'src/app/admin/general-settings/models/settings/climsoft-boundary.model';
import { RegionImportService } from 'src/app/metadata/regions/services/region-import.service';

@Component({
  selector: 'app-climsoft-boundary',
  templateUrl: './climsoft-boundary.component.html',
  styleUrls: ['./climsoft-boundary.component.scss']
})
export class ClimsoftBoundaryComponent {
  @Input()
  public climsoftBoundary!: ClimsoftBoundaryModel;

  protected fileName: string = '';
  protected errorMessage: string = '';
  protected reading: boolean = false;

  constructor(private regionImportService: RegionImportService) { }

  protected onFileSelected(fileInputEvent: Event): void {
    const input = fileInputEvent.target as HTMLInputElement;
    const selectedFile = input.files && input.files.length > 0 ? input.files[0] : undefined;
    input.value = '';

    this.errorMessage = '';
    this.fileName = '';
    if (!selectedFile) {
      this.errorMessage = 'No file selected';
      return;
    }

    // The API reads the file the same way as a region import (GeoJSON or a
    // zipped shapefile, in any coordinate system), merges its shapes into one
    // boundary and returns its centre.
    this.reading = true;
    this.regionImportService.readBoundary(selectedFile).pipe(take(1)).subscribe({
      next: result => {
        this.reading = false;
        this.fileName = selectedFile.name;
        this.climsoftBoundary.boundary = result.boundary;
        this.climsoftBoundary.longitude = result.longitude;
        this.climsoftBoundary.latitude = result.latitude;
      },
      error: (err: HttpErrorResponse) => {
        this.reading = false;
        const message = err.error?.message;
        this.errorMessage = typeof message === 'string' && message ? message : 'The file could not be read.';
      },
    });
  }

}
