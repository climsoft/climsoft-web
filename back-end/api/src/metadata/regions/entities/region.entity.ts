import { AppBaseEntity, BaseLogVo } from "src/shared/entity/app-base-entity";
import { Check, Column, Entity, Index, MultiPolygon, PrimaryGeneratedColumn, Unique } from "typeorm";
import { RegionTypeEnum } from "../../regions/enums/region-types.enum";

@Entity("regions")
@Check("CHK_regions_name_not_empty", `"name" <> ''`)
// Unique per type, not globally: a drainage basin may share a name with a county.
// Region import upserts on this constraint (ON CONFLICT (name, region_type)).
@Unique("UQ_regions_name_region_type", ["name", "regionType"])
export class RegionEntity extends AppBaseEntity {
  @PrimaryGeneratedColumn({ name: 'id', type: 'int' })
  id!: number;

  @Column({ name: 'name', type: 'varchar' })
  name!: string;

  @Column({ name: 'description', type: 'varchar', nullable: true })
  description!: string | null;

  @Column({ name: 'region_type', type: 'enum', enum: RegionTypeEnum })
  @Index()
  regionType!: RegionTypeEnum;

  @Column({ name: 'boundary', type: 'geometry', spatialFeatureType: 'MultiPolygon', srid: 4326 })
  @Index({ spatial: true })
  boundary!: MultiPolygon;

  @Column({ name: "color", type: "varchar", nullable: true })
  color!: string | null;

  @Column({ name: "comment", type: "varchar", nullable: true })
  comment!: string | null;

  @Column({ name: 'log', type: 'jsonb', nullable: true })
  log!: BaseLogVo[] | null;
}

