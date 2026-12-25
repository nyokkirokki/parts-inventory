import { quantities, scales } from "@shared/engineering";

// Identifiers and vocabulary below are compile-time constants. User-supplied
// values and keys are bound by the caller. Never CAST arbitrary text to zero.
export const baseUnitSql =
  "CASE lower(trim(t.key)) " +
  quantities
    .flatMap((q) => q.keys.map((k) => "WHEN '" + k + "' THEN '" + q.base + "'"))
    .join(" ") +
  " END";

const factors =
  "CASE prefix " +
  Object.entries(scales)
    .map(([p, n]) => "WHEN '" + p + "' THEN " + n)
    .join(" ") +
  " END";

// Input columns: raw, unit, base_unit. The correlated scalar is shared by
// filters and global sorting, including rows written before typed attributes.
export const engineeringSql = `(
  WITH source AS (
    SELECT CASE WHEN base_unit='%' AND substr(raw,1,1)='±' THEN substr(raw,2) ELSE replace(raw,'Ω','Ω') END AS val,
      coalesce(nullif(trim(replace(unit,'Ω','Ω')),''),base_unit) AS field, base_unit AS base
  ), split AS (
    SELECT *, rtrim(val,'${Object.keys(scales).join('')}FΩHzVWH%') AS digits FROM source
  ), pieces AS (
    SELECT *, substr(val,length(digits)+1) AS suffix,trim(digits) AS mag,
      substr(field,1,length(field)-length(base)) AS field_prefix FROM split
  ), parsed AS (
    SELECT *, CASE WHEN suffix='' THEN field_prefix
      WHEN substr(suffix,-length(base))=base THEN substr(suffix,1,length(suffix)-length(base))
      ELSE suffix END AS prefix,
      CASE WHEN substr(mag,1,1)='+' THEN substr(mag,2) ELSE mag END AS unsigned
    FROM pieces
  ), digits_only AS (
    SELECT *, CASE WHEN substr(unsigned,1,1)='-' THEN '-' ELSE '' END AS sign,
      CASE WHEN substr(unsigned,1,1)='-' THEN substr(unsigned,2) ELSE unsigned END AS body
    FROM parsed
  ), normalized AS (
    SELECT *, CASE WHEN substr(body,1,1)='0' OR substr(body,1,1)='.' THEN
      CASE WHEN substr(ltrim(body,'0'),1,1) GLOB '[1-9]' THEN ltrim(body,'0') ELSE '0'||ltrim(body,'0') END
      ELSE body END AS decimal_body FROM digits_only
  ), checked AS (
    SELECT *, sign || replace(replace(decimal_body,'.e','.0e'),'.E','.0E') ||
      CASE WHEN substr(decimal_body,-1)='.' THEN '0' ELSE '' END AS literal,
      ${factors} AS factor FROM normalized
    WHERE body GLOB '*[0-9]*' AND body NOT GLOB '*[^0-9.eE+/-]*' AND mag NOT LIKE '+-%'
  ), scaled AS (
    SELECT factor * CASE
      WHEN base='W' AND mag NOT GLOB '*[^0-9/]*' AND instr(mag,'/')>1
        AND instr(substr(mag,instr(mag,'/')+1),'/')=0
        THEN CAST(mag AS REAL)/CAST(substr(mag,instr(mag,'/')+1) AS REAL)
      WHEN json_valid(literal) THEN CASE WHEN json_type(literal) IN ('integer','real') THEN CAST(literal AS REAL) END
    END AS result FROM checked
    WHERE substr(field,-length(base))=base AND (base<>'%' OR prefix='')
      AND (field_prefix='' OR field_prefix=prefix
        OR (field_prefix IN ('u','μ','µ') AND prefix IN ('u','μ','µ'))
        OR (field_prefix IN ('K','k') AND prefix IN ('K','k')))
  )
  SELECT CAST(printf('%.15g',result) AS REAL) FROM scaled WHERE abs(result)<=1.7976931348623157e308
)`;
