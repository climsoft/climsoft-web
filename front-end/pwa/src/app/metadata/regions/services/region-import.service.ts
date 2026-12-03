import { Injectable } from "@angular/core";
import { HttpClient, HttpEvent } from "@angular/common/http";
import { Observable } from "rxjs";
import { AppConfigService } from "src/app/app-config.service";
import {
    RegionImportAnalysisModel,
    RegionImportOptionsModel,
    RegionImportPreviewModel,
    RegionImportResultModel,
} from "../models/region-import.model";

/**
 * Region import: upload a GeoJSON or zipped shapefile for a preview, analyse it
 * with the chosen options, then commit or cancel. The API keeps the uploaded
 * file between steps, keyed by `operationId`.
 */
@Injectable({
    providedIn: 'root'
})
export class RegionImportService {
    private endPointUrl: string;

    constructor(
        private appConfigService: AppConfigService,
        private http: HttpClient) {
        this.endPointUrl = `${this.appConfigService.apiBaseUrl}/regions/import`;
    }

    /** Emits upload progress events, then the response carrying the preview. */
    public upload(file: File): Observable<HttpEvent<RegionImportPreviewModel>> {
        const formData = new FormData();
        formData.append('file', file);
        return this.http.post<RegionImportPreviewModel>(this.endPointUrl, formData, { reportProgress: true, observe: 'events' });
    }

    /** Reads a file into one merged boundary, for the Climsoft boundary setting. Saves nothing. */
    public readBoundary(file: File): Observable<{ boundary: number[][][][]; longitude: number; latitude: number }> {
        const formData = new FormData();
        formData.append('file', file);
        return this.http.post<{ boundary: number[][][][]; longitude: number; latitude: number }>(`${this.endPointUrl}/boundary`, formData);
    }

    /** For a .zip holding several shapefiles or GeoJSON files: preview another one. */
    public selectLayer(operationId: string, layer: string): Observable<RegionImportPreviewModel> {
        return this.http.post<RegionImportPreviewModel>(`${this.endPointUrl}/${operationId}/layer`, { layer });
    }

    public analyse(operationId: string, options: RegionImportOptionsModel): Observable<RegionImportAnalysisModel> {
        return this.http.post<RegionImportAnalysisModel>(`${this.endPointUrl}/${operationId}/analyse`, options);
    }

    public commit(operationId: string, options: RegionImportOptionsModel): Observable<RegionImportResultModel> {
        return this.http.post<RegionImportResultModel>(`${this.endPointUrl}/${operationId}/commit`, options);
    }

    public cancel(operationId: string): Observable<void> {
        return this.http.delete<void>(`${this.endPointUrl}/${operationId}`);
    }
}
