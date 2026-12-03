import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, EventEmitter, OnDestroy, Output } from '@angular/core';
import { Subscription, take } from 'rxjs';
import * as L from 'leaflet';
import { RegionTypeEnum } from 'src/app/metadata/regions/models/region-types.enum';
import { PagesDataService, ToastEventTypeEnum } from 'src/app/core/services/pages-data.service';
import { RegionsCacheService } from '../services/regions-cache.service';
import { RegionImportService } from '../services/region-import.service';
import {
  DuplicateNamesAction,
  ExistingRegionsAction,
  RegionImportAnalysisModel,
  RegionImportFieldModel,
  RegionImportOptionsModel,
  RegionImportPreviewModel,
  RegionImportResultModel,
  RegionImportRowStatus,
} from '../models/region-import.model';

type Step = 'select' | 'review' | 'done';
type MapStatus = RegionImportRowStatus | 'ignored';

interface SimplifyOption { label: string; tolerance: number; }

const MAP_COLOURS: Record<MapStatus, string> = {
  new: '#198754',      // bootstrap success
  existing: '#fd7e14', // bootstrap orange
  invalid: '#dc3545',  // bootstrap danger
  ignored: '#6c757d',  // bootstrap secondary
};

@Component({
  selector: 'app-import-regions-dialog',
  templateUrl: './import-regions-dialog.component.html',
  styleUrls: ['./import-regions-dialog.component.scss']
})
export class ImportRegionsDialogComponent implements OnDestroy {
  @Output() public okClick = new EventEmitter<void>();

  protected open: boolean = false;
  protected step: Step = 'select';
  protected busy: boolean = false;
  protected errorMessage: string = '';

  // Select step
  protected selectedRegionType: RegionTypeEnum | null = null;
  protected selectedFile: File | null = null;
  protected uploadProgress: number | null = null;

  // Review step
  protected preview: RegionImportPreviewModel | null = null;
  protected analysis: RegionImportAnalysisModel | null = null;
  protected fieldNames: string[] = [];
  protected nameField: string | null = null;
  protected descriptionField: string | null = null;
  protected duplicateNames: DuplicateNamesAction = 'merge';
  protected parentField: string | null = null;
  protected existingRegions: ExistingRegionsAction = 'replace';
  protected readonly simplifyOptions: SimplifyOption[] = [
    { label: 'None (keep every point)', tolerance: 0 },
    { label: 'Light (about 10 m)', tolerance: 0.0001 },
    { label: 'Medium (about 100 m)', tolerance: 0.001 },
    { label: 'Strong (about 1 km)', tolerance: 0.01 },
  ];
  protected simplify: SimplifyOption = this.simplifyOptions[1];
  protected previewLayer: L.FeatureGroup = L.featureGroup();
  protected readonly mapColours = MAP_COLOURS;

  // Done step
  protected result: RegionImportResultModel | null = null;

  private fieldsByName = new Map<string, RegionImportFieldModel>();
  private uploadSubscription: Subscription | null = null;
  private analyseSubscription: Subscription | null = null;

  constructor(
    private regionImportService: RegionImportService,
    private regionsCacheService: RegionsCacheService,
    private pagesDataService: PagesDataService,
  ) { }

  ngOnDestroy(): void {
    this.discardPendingImport();
  }

  public openDialog(): void {
    this.discardPendingImport();
    this.open = true;
    this.step = 'select';
    this.busy = false;
    this.errorMessage = '';
    this.selectedFile = null;
    this.uploadProgress = null;
    this.preview = null;
    this.analysis = null;
    this.result = null;
    this.previewLayer = L.featureGroup();
  }

  // ── Dialog buttons ──────────────────────────────────────────────────

  protected get primaryButtonLabel(): string {
    switch (this.step) {
      case 'select': return 'Next';
      case 'review': return 'Import';
      case 'done': return 'Close';
    }
  }

  protected get primaryButtonDisabled(): boolean {
    if (this.busy) return true;
    switch (this.step) {
      case 'select': return !this.selectedRegionType || !this.selectedFile;
      case 'review': return this.importableCount === 0;
      case 'done': return false;
    }
  }

  /** Regions the Import button would create or update. */
  protected get importableCount(): number {
    if (!this.analysis) return 0;
    return this.analysis.newCount + (this.existingRegions === 'replace' ? this.analysis.existingCount : 0);
  }

  protected onPrimaryButtonClick(): void {
    switch (this.step) {
      case 'select': this.upload(); break;
      case 'review': this.commit(); break;
      case 'done': this.open = false; break;
    }
  }

  protected onOpenChange(open: boolean): void {
    this.open = open;
    if (!open) this.discardPendingImport();
  }

  protected onBackClick(): void {
    this.discardPendingImport();
    this.step = 'select';
    this.errorMessage = '';
  }

  // ── Select step ─────────────────────────────────────────────────────

  protected onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.selectedFile = input.files && input.files.length > 0 ? input.files[0] : null;
    this.errorMessage = '';
    // Clear the input, so picking the same file again (e.g. after fixing it) still raises a change.
    input.value = '';
  }

  private upload(): void {
    if (!this.selectedFile || !this.selectedRegionType) return;

    this.busy = true;
    this.errorMessage = '';
    this.uploadProgress = 0;

    this.uploadSubscription?.unsubscribe();
    this.uploadSubscription = this.regionImportService.upload(this.selectedFile).subscribe({
      next: event => {
        if (event.type === HttpEventType.UploadProgress && event.total) {
          this.uploadProgress = Math.round(100 * event.loaded / event.total);
        } else if (event.type === HttpEventType.Response && event.body) {
          this.uploadProgress = null;
          this.showPreview(event.body);
        }
      },
      error: err => {
        this.busy = false;
        this.uploadProgress = null;
        this.errorMessage = this.toMessage(err);
      },
    });
  }

  // ── Review step ─────────────────────────────────────────────────────

  private showPreview(preview: RegionImportPreviewModel): void {
    // The dialog was closed while the file was being read.
    if (!this.open) {
      this.regionImportService.cancel(preview.operationId).pipe(take(1)).subscribe({ error: () => { } });
      return;
    }

    this.preview = preview;
    this.fieldsByName = new Map(preview.fields.map(field => [field.name, field]));
    this.fieldNames = preview.fields.map(field => field.name);
    this.nameField = preview.suggestedNameField ?? this.fieldNames[0] ?? null;
    this.descriptionField = null;
    // For GADM, same-named regions are usually different places in different
    // parents (e.g. a "Township" ward in nine sub-counties), so keep them apart.
    this.parentField = preview.suggestedParentField;
    this.duplicateNames = preview.suggestedParentField ? 'qualify' : 'merge';
    this.existingRegions = 'replace';
    this.simplify = this.simplifyOptions[1];
    this.analysis = null;
    this.step = 'review';
    this.buildPreviewLayer(preview);
    this.analyse();
  }

  protected fieldDisplayFn = (field: string): string => {
    const samples = this.fieldsByName.get(field)?.samples ?? [];
    return samples.length > 0 ? `${field}  (e.g. ${samples.join(', ')})` : field;
  };

  protected simplifyDisplayFn = (option: SimplifyOption): string => option.label;

  protected onLayerChange(layer: string | null): void {
    if (!this.preview || !layer || layer === this.preview.layer) return;
    this.busy = true;
    this.errorMessage = '';
    this.analyseSubscription?.unsubscribe();
    this.analyseSubscription = this.regionImportService.selectLayer(this.preview.operationId, layer).subscribe({
      next: preview => {
        this.busy = false;
        this.showPreview(preview);
      },
      error: err => {
        this.busy = false;
        this.errorMessage = this.toMessage(err);
      },
    });
  }

  protected onParentFieldChange(field: string | null): void {
    this.parentField = field;
    this.analyse();
  }

  protected onRegionTypeChange(regionType: RegionTypeEnum | null): void {
    this.selectedRegionType = regionType;
    // Whether a name already exists depends on the type.
    if (this.step === 'review') this.analyse();
  }

  protected onNameFieldChange(field: string | null): void {
    this.nameField = field;
    this.analyse();
  }

  protected onDescriptionFieldChange(field: string | null): void {
    this.descriptionField = field;
    this.analyse();
  }

  protected onDuplicateNamesChange(action: DuplicateNamesAction): void {
    this.duplicateNames = action;
    this.analyse();
  }

  private buildOptions(): RegionImportOptionsModel | null {
    if (!this.selectedRegionType || !this.nameField) return null;
    if (this.duplicateNames === 'qualify' && !this.parentField) return null;
    return {
      regionType: this.selectedRegionType,
      nameField: this.nameField,
      descriptionField: this.descriptionField,
      duplicateNames: this.duplicateNames,
      parentField: this.duplicateNames === 'qualify' ? this.parentField : null,
      existingRegions: this.existingRegions,
      simplifyTolerance: this.simplify.tolerance,
    };
  }

  private analyse(): void {
    const options = this.buildOptions();
    if (!this.preview || !options) {
      this.analysis = null;
      this.restyleMap();
      return;
    }

    this.busy = true;
    this.errorMessage = '';
    this.analyseSubscription?.unsubscribe();
    this.analyseSubscription = this.regionImportService.analyse(this.preview.operationId, options).subscribe({
      next: analysis => {
        this.busy = false;
        this.analysis = analysis;
        this.restyleMap();
      },
      error: err => {
        this.busy = false;
        this.errorMessage = this.toMessage(err);
      },
    });
  }

  private buildPreviewLayer(preview: RegionImportPreviewModel): void {
    // A new group instance, so app-map picks it up through ngOnChanges and zooms to it.
    this.previewLayer = L.featureGroup();
    L.geoJSON(preview.map as any, {
      style: { color: MAP_COLOURS.new, weight: 1, fillOpacity: 0.15 },
    }).addTo(this.previewLayer);
  }

  /** Colours each shape by what the import would do with it, and labels it with its region name. */
  private restyleMap(): void {
    const statusByIndex = new Map<number, { status: MapStatus; name: string | null }>();
    for (const row of this.analysis?.rows ?? []) {
      row.featureIndexes.forEach((index, position) => {
        const ignored = position > 0 && this.duplicateNames === 'keep_first';
        statusByIndex.set(index, { status: ignored ? 'ignored' : row.status, name: row.name });
      });
    }

    this.previewLayer.eachLayer(group => {
      (group as L.GeoJSON).eachLayer((layer: any) => {
        const info = statusByIndex.get(layer.feature?.properties?.i);
        const status: MapStatus = info?.status ?? 'invalid';
        layer.setStyle({ color: MAP_COLOURS[status] });
        layer.bindTooltip(info?.name ?? '(no name)', { sticky: true });
      });
    });
  }

  private commit(): void {
    const options = this.buildOptions();
    if (!this.preview || !options) return;

    this.busy = true;
    this.errorMessage = '';
    const operationId = this.preview.operationId;
    this.regionImportService.commit(operationId, options).pipe(take(1)).subscribe({
      next: result => {
        this.busy = false;
        // The API deletes the uploaded file once it is saved.
        this.preview = null;
        this.result = result;
        this.step = 'done';

        if (result.created > 0 || result.updated > 0) {
          this.regionsCacheService.checkForUpdates();
          this.okClick.emit();
        }

        const saved = result.created + result.updated;
        this.pagesDataService.showToast({
          title: 'Regions Import',
          message: `${saved} region(s) saved` + (result.failed.length > 0 ? `, ${result.failed.length} failed` : ''),
          type: result.failed.length > 0 ? ToastEventTypeEnum.WARNING : ToastEventTypeEnum.SUCCESS,
        });
      },
      error: err => {
        this.busy = false;
        this.errorMessage = this.toMessage(err);
      },
    });
  }

  // ── Shared ──────────────────────────────────────────────────────────

  /** Deletes the uploaded file on the API when the user leaves without importing. */
  private discardPendingImport(): void {
    this.uploadSubscription?.unsubscribe();
    this.analyseSubscription?.unsubscribe();
    this.busy = false;
    if (this.preview) {
      this.regionImportService.cancel(this.preview.operationId).pipe(take(1)).subscribe({ error: () => { } });
      this.preview = null;
    }
    this.analysis = null;
  }

  private toMessage(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      if (err.status === 0 || err.status === 504) return 'Could not reach the server. Check your connection and try again.';
      if (err.status === 413) return 'The file is too large to upload.';
      const message = err.error?.message;
      if (Array.isArray(message)) return message.join('; ');
      if (typeof message === 'string' && message) return message;
      return `The server returned an error (${err.status}).`;
    }
    return err instanceof Error ? err.message : String(err);
  }
}
