# Climsoft Web Regions — Importing Boundaries
# Overview

*A guide for system administrators: what a region is, which files Climsoft can
import, what the import dialog asks you and why, and what happens to regions
that already exist.*

> **In one line:** you upload a boundary file once (GeoJSON or a zipped
> shapefile, e.g. a GADM download), review it on a map, choose which property
> holds the names, and Climsoft saves each shape as a named region of the type
> you picked.

---

## 1. What regions are for

A **region** is a named area with a boundary: a county, a drainage basin, a
climate zone, a flood zone. Climsoft does not use regions to store
observations. It uses them to **group stations by where they are**:

- The station search lets you pick one or more regions and keeps only the
  stations whose location falls inside them.
- The stations tree map counts stations per region.

Both checks run **in the browser, against the regions cached on the device**,
so they work offline. This is why boundary detail matters (see §5.4): every
device that opens Climsoft downloads every region.

Each region has a **type**:

| Type | Typical source |
|---|---|
| `administration` | National or GADM administrative boundaries (country, county, sub-county, ward). |
| `drainage_basin` | Hydrological catchments, e.g. HydroSHEDS or a national water authority. |
| `climate_zone` | Köppen or national climate zoning. |
| `flood_zone` | Flood-risk areas digitised by the institution. |

A region's **name is unique within its type**, not across all types. A county
and a basin can both be called "Tana"; two counties cannot.

---

## 2. Supported files

| File | Notes |
|---|---|
| **GeoJSON** (`.geojson`, `.json`) | A FeatureCollection, a single Feature, or a bare Polygon/MultiPolygon. |
| **Zipped shapefile** (`.zip`) | Must hold the `.shp` and `.dbf`. The `.prj` (coordinate system) and `.cpg` (text encoding) are optional but strongly recommended. The `.shx` is not needed. |
| **Zipped GeoJSON** (`.zip`) | e.g. GADM's `gadm41_KEN_1.json.zip`. |

A lone `.shp` is rejected: the names live in the `.dbf`, and the coordinate
system in the `.prj`. Zip all the files that share the shapefile's name together.

**A zip can hold several layers.** GADM's shapefile download is one zip with a
file per level (`gadm41_KEN_0` … `gadm41_KEN_3`). Climsoft lists them and lets
you switch between them in the dialog without uploading again.

Only **areas** are imported. Points and lines in the file are left out and
counted in a warning.

### Coordinate systems

Regions are stored in longitude/latitude (WGS 84, EPSG:4326). A file in another
system is converted on upload:

- **Shapefile:** read from the `.prj`. Without one, the coordinates are
  assumed to be WGS 84 and the preview says so.
- **GeoJSON:** read from the legacy `crs` member if it has one, e.g.
  `"urn:ogc:def:crs:EPSG::21037"`.

A file with **no coordinate system whose numbers are not plausible
longitudes/latitudes** (e.g. UTM metres) is rejected with a message, rather
than saved somewhere in the ocean. Add the `.prj` to the zip, or re-export the
file as WGS 84.

### Text encoding

Shapefile names are decoded using the `.cpg`. Without one, Climsoft tries UTF-8
and falls back to Windows-1252 if the names come out garbled, and tells you it
did. If accented names look wrong in the preview, add the `.cpg`.

---

## 3. Where to get boundaries

- **GADM** ([gadm.org](https://gadm.org)): administrative boundaries for every
  country, levels 0 (country) to 3 or more. Download the shapefile zip or the
  per-level GeoJSON. Climsoft recognises GADM's fields and fills in the dialog
  for you (§5.1, §5.3).
- **National mapping or statistics agencies:** often more current than GADM
  for recent boundary changes.
- **Your own files:** basins, zones or areas digitised in QGIS. Export as
  GeoJSON in WGS 84, or zip the shapefile with its `.prj`.

---

## 4. The import, step by step

Open **Metadata → Regions**, then **Import**.

```mermaid
flowchart LR
    SEL["1️⃣ Select<br/>region type + file"]
    UP["📤 Upload<br/>(read on the server)"]
    REV["2️⃣ Review<br/>map, fields, options"]
    IMP["💾 Import<br/>(one transaction)"]
    DONE["3️⃣ Done<br/>created / updated /<br/>left / failed"]

    SEL --> UP --> REV --> IMP --> DONE
    REV -. "Back" .-> SEL
```

1. **Select.** Choose the region type and the file, then **Next**. The file is
   uploaded and read on the server, which returns a preview.
2. **Review.** The map shows every shape, coloured by what will happen to it.
   Choose where names come from and how to handle duplicates and existing
   regions (§5). The table below the map lists every region that will be
   saved, and updates as you change options.
3. **Import.** Everything is saved in one go. The summary shows how many
   regions were created, updated, left as they were, and which failed and why.

**Cancel** or closing the dialog discards the uploaded file. Nothing is saved
until you press **Import**.

Map colours:

| Colour | Meaning |
|---|---|
| Green | New region. |
| Orange | A region of this type with this name already exists. |
| Red | No name in the chosen field; will not be imported. |
| Grey | Ignored duplicate (only with "Keep the first", §5.2). |

---

## 5. The review options

### 5.1 Name and description

**Name from** picks the property that holds each region's name. Each option
shows a few sample values so you can tell `NAME_2` from `GID_2`. Climsoft
suggests one:

- For GADM files, the name of the file's own level: `COUNTRY` for level 0,
  `NAME_1` for level 1, and so on.
- Otherwise, a property whose name contains "name".

Shapes with an empty name are listed as **Not imported**.

**Description from** is optional and defaults to *None*. GADM files have
nothing that makes a useful description (`TYPE_n` is the same for every shape
in a level). Use it for your own files when they carry a remarks or
description column.

### 5.2 Shapes that share a name

This section appears only when two or more shapes in the file have the same
name. What is right depends on what the duplicates **are**:

| Option | Use when | Example |
|---|---|---|
| **Keep them apart by adding another field to the name** | The same name means **different places**. | GADM level 3 has nine wards called "Township", in nine sub-counties. They become `Township (Kanduyi)`, `Township (Kisumu Central)`, … |
| **Merge them into one region** | The same name means **pieces of one place**. | A district stored as one shape per island, or a flood zone drawn as three polygons. |
| **Keep the first, ignore the rest** | Rarely. The other shapes' area is lost. | — |

With **Keep them apart**:

- Choose the field to add, usually the parent region. For GADM it is
  suggested: `NAME_{n-1}`, or `COUNTRY` for level 1.
- **Only the duplicated names change.** A ward with a unique name keeps it.
- Shapes that share **both** the name and the added field are merged, since
  they are almost certainly pieces of one place.

The default is **Keep them apart** when a parent field is suggested (GADM),
otherwise **Merge**.

> **Why not merge GADM duplicates?** Even at level 2, Kenya has two "Lugari"
> shapes, one in Bungoma and one in Kakamega. Merging them would make one
> region spanning two counties, and a station search for "Lugari" would return
> stations from both.

### 5.3 Regions that already exist

This section appears when some names are already used by regions **of the
same type**:

- **Replace their boundary and description** (default). Use this to load a
  corrected or more recent file.
- **Leave them as they are.** Use this to add only the regions that are
  missing.

Regions of the type that are **not** in the file are never touched. To start
over, use **Delete All** on the regions page first.

### 5.4 Simplify boundaries

Boundary files are often far more detailed than Climsoft needs to decide
whether a station is inside a county. That detail is downloaded to every
device and checked on every station search. Simplifying removes boundary
points that add little to the shape.

#### What the tolerance means

The tolerance is the **furthest any part of a boundary may move** from where
the file put it. It is set in degrees. A degree of latitude is about 111 km
everywhere, so:

| Option | Tolerance | Boundary may move up to | Typical use |
|---|---|---|---|
| None | 0 | 0 | Every point kept. |
| **Light** (default) | 0.0001° | ~11 m | Any region. The difference does not show on the map. |
| Medium | 0.001° | ~110 m | Provinces, districts, climate zones. |
| Strong | 0.01° | ~1.1 km | Country outlines and other large regions only. |

Across a region the shift is not a small allowance that some points use: in
practice almost every region has a stretch of boundary that moves the full
tolerance.

#### How it affects stations

**Stations never move.** Their coordinates are not touched by a region import.
What changes is which side of a boundary they fall on:

- **Only stations near a boundary can be affected.** A station further than
  the tolerance from every boundary is always placed in the same region, at
  any setting. At **Light**, that means any station more than about 11 m from
  a boundary.
- **A station near a boundary may land in the neighbouring region.** The
  boundary moved past it.
- **A station may land in no region, or in two.** Each region is simplified
  on its own, so two neighbours sharing a border no longer meet exactly: small
  gaps and overlaps appear along it. A station in a gap is missed by a station
  search on either region; a station in an overlap is found by both, and
  counted twice in the stations tree map.

**Measured on GADM Zimbabwe**, comparing each setting with the original
boundaries:

| Level (regions) | Setting | Points | Size | Land in a different region | Overlap between neighbours |
|---|---|---|---|---|---|
| 1, provinces (10) | None | 141,299 | 2.2 MB | — | — |
| | Light | 30,706 | 0.5 MB | 0.002% | 0.2 km² |
| | Medium | 8,602 | 0.1 MB | 0.03% | 4 km² |
| | Strong | 1,653 | 0.03 MB | 0.34% | 84 km² |
| 2, districts (91) | None | 366,800 | 5.6 MB | — | — |
| | Light | 75,832 | 1.2 MB | 0.005% | 0.9 km² |
| | Medium | 21,279 | 0.3 MB | 0.08% | 23 km² |
| | Strong | 4,313 | 0.07 MB | 0.79% | 604 km² |
| 3, wards (1,960) | None | 1,751,288 | 26.8 MB | — | — |
| | Light | 338,778 | 5.2 MB | 0.02% | 7 km² |
| | Medium | 99,107 | 1.6 MB | 0.30% | 192 km² |
| | Strong | 22,287 | 0.4 MB | 3.1% | 4,014 km² |

*"Land in a different region"* is the share of the country where a station,
if placed there, would be assigned differently. As a rough guide, for 3,000
stations spread evenly over Zimbabwe's wards that is about 1 station at
**Light**, 9 at **Medium** and 90 at **Strong**. Real networks are not spread
evenly: stations cluster in towns, where wards are smallest and boundaries
closest together, so expect more than that.

**Small regions suffer most.** Simplification moves a boundary by the same
distance whatever the region's size, so a ward of 1 km² loses its shape at
**Strong** while a province of 40,000 km² does not notice. Of Zimbabwe's 1,960
wards, the area changed by more than 5% for 1 ward at **Light**, 60 at
**Medium** and 605 at **Strong** (94 of those by more than 20%).

#### Choosing a setting

1. **Start from the smallest region in the file**, not the typical one. A
   tolerance should be well under the width of the narrowest region.
2. **Keep Light unless the size is a problem.** It cuts the size by about
   80% with no visible change and almost no reassigned stations. The saving
   from **Medium** or **Strong** matters only for files of thousands of
   regions.
3. **Use None or Light where stations sit on boundaries by design:**
   - **Drainage basins.** A river gauge is placed at a basin's outlet, which
     is exactly where that basin's boundary crosses the river.
   - **Flood zones.** They are narrow and follow rivers, where many stations are.
   - **Wards and other urban regions**, where stations and boundaries are dense.
4. **Medium or Strong are fine for large regions with few boundary
   stations:** country outlines, provinces, climate zones.

A setting is not permanent: re-import the same file with a different setting
and **Replace their boundary and description** (§5.3).

---

## 6. What happens when you press Import

For each region in the table, in **one database transaction**:

1. The shapes are repaired if invalid (self-intersections, wrong ring order).
2. Shapes being merged are dissolved into one.
3. The boundary is simplified at the chosen tolerance.
4. The region is created, or replaced or left according to §5.3.

**One bad shape does not stop the import.** If a region cannot be saved it is
listed under *failed* with the reason, and the rest are saved.

Afterwards every device refreshes its cached regions on its next metadata
check.

Large files take time: the 1,441 wards of GADM Kenya level 3 take about 20
seconds to save. The dialog shows *Working...* until it is done.

---

## 7. The Climsoft boundary setting

**Admin → General Settings → Climsoft boundary** is the outline of the whole
area Climsoft covers, e.g. the country. It accepts the same files as the region
import, read the same way, but:

- **All shapes are merged** into one boundary. A GADM level 1 file gives the
  country's outline.
- The centre is the boundary's centroid.
- Nothing is saved as a region.

---

## 8. Troubleshooting

| Message or symptom | Cause and fix |
|---|---|
| *"A shapefile is several files…"* | Zip the `.shp` with its `.dbf` and `.prj`, and upload the zip. |
| *"The coordinates are not longitude/latitude…"* | The file is projected and has no coordinate system. Add the `.prj`, or re-export as WGS 84. |
| *"This import has expired…"* | The uploaded file was cleared from the server, e.g. after a restart or a long pause. Upload it again. |
| Accented names look wrong | The shapefile has no `.cpg`. Add one, e.g. containing `UTF-8`. |
| A station search misses stations near a boundary | The boundary was simplified too strongly. Re-import with **Light** or **None** and **Replace**. |
| Regions appear in the wrong place | The `.prj` does not match the coordinates. Check the file in QGIS. |

---

## Glossary

| Term | Meaning |
|---|---|
| **Region** | A named area with a boundary, of one region type. Names are unique within a type. |
| **Region type** | The kind of area: administration, drainage basin, climate zone or flood zone. |
| **GADM** | A free global database of administrative boundaries, published per country and level. |
| **Level** | In GADM, the depth of the administrative hierarchy: 0 is the country, 1 the first subdivision (e.g. county), and so on. |
| **Layer** | One shapefile or GeoJSON file inside an uploaded zip. |
| **Parent field** | The property naming the region one level up, added to duplicated names to keep them apart. |
| **CRS** | Coordinate reference system. Climsoft stores WGS 84 longitude/latitude (EPSG:4326). |
| **`.prj` / `.cpg`** | Shapefile companions holding the coordinate system and the text encoding. |
| **Simplification tolerance** | How far, in degrees, a simplified boundary may move from the original. |
