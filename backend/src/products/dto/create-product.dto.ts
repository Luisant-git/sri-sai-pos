import { IsString, IsOptional, IsNumber, IsInt, Min, IsBoolean, IsArray, IsNotEmpty } from 'class-validator';

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsOptional()
  barcode?: string;

  @IsInt()
  @IsOptional()
  categoryId?: number;

  @IsInt()
  @IsOptional()
  brandId?: number;

  @IsInt()
  unitId: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  purchaseRate?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  sellingRate?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  mrp?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  taxPercent?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  minStock?: number;

  @IsInt()
  @IsOptional()
  supplierId?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  wholesaleRate?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  reorderLevel?: number;

  @IsNumber()
  @IsOptional()
  @Min(0)
  currentStock?: number;

  @IsString()
  @IsOptional()
  hsnCode?: string;

  @IsString()
  @IsOptional()
  imageUrl?: string | null;

  @IsBoolean()
  @IsOptional()
  isManufacturingProduct?: boolean;

  @IsNumber()
  @IsOptional()
  sqM?: number;

  @IsInt()
  @IsOptional()
  noOfLabels?: number;

  @IsInt()
  @IsOptional()
  noOfUps?: number;

  @IsArray()
  @IsNumber({}, { each: true })
  @IsOptional()
  rawMaterials?: number[];
}
