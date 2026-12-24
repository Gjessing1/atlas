"""Kartverket's two downloads -> the one GeoPackage depth-schema.yml reads.

Runs inside the GDAL image (build-depth.sh):

    prepare.py <depth.gdb> <wrecks.gpkg> <ocean.shp or -> <out.gpkg> [west south east north]

The box limits it to an area, for a trial build. Prints a JSON summary last.
"""

import json
import os
import shutil
import subprocess
import sys

import numpy as np
from osgeo import gdal, ogr, osr

gdal.UseExceptions()
gdal.PushErrorHandler("CPLQuietErrorHandler")
gdal.SetConfigOption("OGR_SQLITE_SYNCHRONOUS", "OFF")
gdal.SetConfigOption("OGR_SQLITE_CACHE", "512")

GDB, WRECKS, OCEAN, OUT = sys.argv[1:5]
BOX = [float(value) for value in sys.argv[5:9]] or None
# Where "no data" is worth drawing: the mainland coast and its neighbours' waters.
MISSING_BOX = BOX or [3, 57, 32, 72]
TMP = os.path.join(os.path.dirname(OUT), "prepare")

shutil.rmtree(TMP, ignore_errors=True)
os.makedirs(TMP)
if os.path.exists(OUT):
    os.remove(OUT)

wgs84 = osr.SpatialReference()
wgs84.ImportFromEPSG(4326)
wgs84.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
out = gdal.GetDriverByName("GPKG").Create(OUT, 0, 0, 0, gdal.GDT_Unknown)
TABLES = {
    "area": (ogr.wkbMultiPolygon, {"k": ogr.OFTString, "z": ogr.OFTInteger, "min": ogr.OFTReal, "max": ogr.OFTReal}),
    "quality": (ogr.wkbMultiPolygon, {"zoc": ogr.OFTString}),
    "contour": (ogr.wkbMultiLineString, {"d": ogr.OFTInteger, "z": ogr.OFTInteger}),
    "point": (
        ogr.wkbPoint,
        {"k": ogr.OFTString, "z": ogr.OFTInteger, "d": ogr.OFTReal, "t": ogr.OFTString, "name": ogr.OFTString},
    ),
}
for name, (kind, fields) in TABLES.items():
    layer = out.CreateLayer(name, wgs84, kind, ["GEOMETRY_NAME=geom", "SPATIAL_INDEX=NO"])
    for field, type_ in fields.items():
        layer.CreateField(ogr.FieldDefn(field, type_))
out = None


def add(table, source, sql):
    """Append a query's rows to a table."""
    gdal.VectorTranslate(
        OUT,
        source,
        options=gdal.VectorTranslateOptions(
            accessMode="append",
            layerName=table,
            SQLStatement=sql,
            SQLDialect="SQLite",
            geometryType="PROMOTE_TO_MULTI" if table != "point" else None,
            spatFilter=BOX,
            transactionSize=200000,
        ),
    )


def say(text):
    print(f">> {text}", flush=True)


say("depth, drying, land, danger and unsurveyed areas")
add("area", GDB, "SELECT 'depth' AS k, 6 AS z, minimumsdybde AS min, maksimumsdybde AS max, SHAPE FROM dybdeareal")
add("area", GDB, "SELECT 'dry' AS k, 8 AS z, SHAPE FROM torrfall")
add("area", GDB, "SELECT 'danger' AS k, 9 AS z, SHAPE FROM fareomrade")
add("area", GDB, "SELECT 'unsurveyed' AS k, 6 AS z, SHAPE FROM ikkekartlagtsjomaltomr")
# Land is measured against, never drawn: the deepest zoom only.
add("area", GDB, "SELECT 'land' AS k, 13 AS z, SHAPE FROM landareal")

say("survey quality")
add("quality", GDB, "SELECT catzoc AS zoc, SHAPE FROM datakvalitet")

say("contours")
add(
    "contour",
    GDB,
    "SELECT dybde AS d, CASE WHEN dybde IN (5, 10, 20, 50) THEN 11 ELSE 12 END AS z, SHAPE FROM dybdekurve",
)

say("rocks and shoals")
add("point", GDB, "SELECT 'rock' AS k, 10 AS z, SHAPE FROM skjer")
# Every shoal is kept; the shallow ones show earlier.
add(
    "point",
    GDB,
    "SELECT 'shoal' AS k, CASE WHEN dybde < 10 THEN 11 WHEN dybde < 20 THEN 12 ELSE 13 END AS z, dybde AS d, SHAPE FROM grunne",
)

say("wrecks and foul ground")
add(
    "point",
    WRECKS,
    """SELECT 'wreck' AS k, 9 AS z, dybde AS d, objektnavnnorsk AS name,
         CASE vraktype WHEN 'farligVrak' THEN 'dangerous' WHEN 'ikkeFarligVrak' THEN 'not-dangerous'
           WHEN 'strandetVrak' THEN 'stranded' WHEN 'spreddeVrakrester' THEN 'scattered'
           WHEN 'vrakMedBareSynligMast' THEN 'masts' END AS t,
         CastToXY(posisjon) AS geom FROM vrak_posisjon""",
)
add(
    "point",
    WRECKS,
    """SELECT 'wreck' AS k, 9 AS z, dybde AS d, objektnavnnorsk AS name,
         CASE vraktype WHEN 'ikkeFarligVrak' THEN 'not-dangerous' ELSE 'dangerous' END AS t,
         CastToXY(ST_PointOnSurface("område")) AS geom FROM vrak_omrade""",
)
add(
    "point",
    WRECKS,
    """SELECT CASE WHEN hefteurenbunntype IN ('urenBunn', 'urentOmråde') THEN 'foul' ELSE 'obstruction' END AS k,
         10 AS z, dybde AS d, objektnavnnorsk AS name,
         CASE hefteurenbunntype WHEN 'brønnhode' THEN 'wellhead' WHEN 'fortøyning' THEN 'mooring'
           WHEN 'pålerUnderVannflaten' THEN 'piles' WHEN 'kunstigFiskerev' THEN 'reef' END AS t,
         CastToXY(posisjon) AS geom FROM hefteurenbunn_posisjon""",
)

say("soundings")
# 10.6 million of them at 50 m apart. The shallowest in each cell of about 100 m
# is kept, and the shallowest in each 400 m one shows a zoom earlier: thinning a
# chart may only ever make it look shallower.
gdb = gdal.OpenEx(GDB)
source = gdb.GetLayerByName("dybdepunkt")
defn = source.GetLayerDefn()
names = [defn.GetFieldDefn(i).GetName() for i in range(defn.GetFieldCount())]
source.SetIgnoredFields([name for name in names if name != "dybde"])
if BOX:
    source.SetSpatialFilterRect(*BOX)
xs, ys, ds = [], [], []
for batch in source.GetArrowStreamAsNumPy(options=["USE_MASKED_ARRAYS=NO"]):
    # Little-endian WKB points: 5 bytes of header, then x and y.
    placed = np.array([shape is not None for shape in batch["SHAPE"]])
    xy = np.frombuffer(b"".join(batch["SHAPE"][placed]), dtype=np.dtype([("h", "V5"), ("x", "<f8"), ("y", "<f8")]))
    xs.append(xy["x"])
    ys.append(xy["y"])
    ds.append(np.asarray(batch["dybde"], dtype="f8")[placed])
x, y, d = np.concatenate(xs), np.concatenate(ys), np.concatenate(ds)
known = np.isfinite(d)
x, y, d = x[known], y[known], d[known]


def shallowest(width, height):
    """Index of the shallowest sounding in each cell."""
    cell = ((x + 180) / width).astype("i8") * 1_000_000 + ((y + 90) / height).astype("i8")
    order = np.lexsort((d, cell))
    cells = cell[order]
    first = np.ones(len(cells), dtype=bool)
    first[1:] = cells[1:] != cells[:-1]
    return order[first]


near = shallowest(0.00183, 0.00082)
early = np.zeros(len(d), dtype=bool)
early[shallowest(0.00732, 0.0033)] = True
target = gdal.OpenEx(OUT, gdal.OF_VECTOR | gdal.OF_UPDATE)
points = target.GetLayerByName("point")
points.StartTransaction()
feature = ogr.Feature(points.GetLayerDefn())
for i in near:
    feature.SetFID(-1)
    feature.SetField("k", "sounding")
    feature.SetField("z", 12 if early[i] else 13)
    feature.SetField("d", float(d[i]))
    geometry = ogr.Geometry(ogr.wkbPoint)
    geometry.SetPoint_2D(0, float(x[i]), float(y[i]))
    feature.SetGeometryDirectly(geometry)
    points.CreateFeature(feature)
points.CommitTransaction()
feature = points = target = None

if OCEAN != "-":
    say("sea the data says nothing about")
    # On a grid of about 60 m, which is only ever drawn. A warning tests the real shapes.
    ocean, raster, sieved, missing = (os.path.join(TMP, name) for name in ("ocean.fgb", "a.tif", "b.tif", "c.fgb"))
    box = [str(value) for value in MISSING_BOX]
    grid = ["-te", *box, "-tr", "0.001", "0.0005", "-ot", "Byte", "-co", "COMPRESS=LZW", "-co", "TILED=YES"]
    run = lambda *command: subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
    run("ogr2ogr", "-f", "FlatGeobuf", ocean, OCEAN,
        "-spat", *box, "-spat_srs", "EPSG:4326",
        "-t_srs", "EPSG:4326", "-nlt", "PROMOTE_TO_MULTI")
    run("gdal_rasterize", "-q", "-burn", "1", "-init", "0", "-a_nodata", "none", *grid, ocean, raster)
    # Every pixel the data touches, so a shoreline drawn differently in OSM is not a hole.
    run("gdal_rasterize", "-q", "-burn", "0", "-at", "-l", "area", OUT, raster)
    run("gdal_sieve.py", "-q", "-st", "400", "-8", "-nomask", raster, sieved)
    run("gdal_polygonize.py", "-q", "-nomask", sieved, "-f", "FlatGeobuf", missing, "missing", "v")
    holes = gdal.OpenEx(missing)
    if holes and holes.GetLayer(0).GetFeatureCount():
        add("area", missing, "SELECT 'nodata' AS k, 6 AS z, geometry FROM missing WHERE v = 1")

shutil.rmtree(TMP, ignore_errors=True)

ds = gdal.OpenEx(OUT)
summary = {}
for sql in (
    "SELECT k, count(*) FROM area GROUP BY k",
    "SELECT k, count(*) FROM point GROUP BY k",
    "SELECT 'contour', count(*) FROM contour",
    "SELECT 'quality ' || zoc, count(*) FROM quality GROUP BY zoc",
):
    rows = ds.ExecuteSQL(sql)
    summary.update({row.GetField(0): row.GetField(1) for row in rows})
    ds.ReleaseResultSet(rows)


def extracted(path, layer):
    """The day the source cut the file from its database."""
    source = gdal.OpenEx(path)
    rows = source.ExecuteSQL(f"SELECT substr(max(datauttaksdato), 1, 10) FROM {layer}", dialect="SQLite")
    day = rows.GetNextFeature().GetField(0).replace("/", "-")
    source.ReleaseResultSet(rows)
    return day


print(
    json.dumps(
        {
            "dataDate": extracted(GDB, "datakvalitet"),
            "wreckDate": extracted(WRECKS, "vrak_posisjon"),
            "features": summary,
        }
    )
)
