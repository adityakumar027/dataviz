// The definitions that the panel specs share. Each one comes from `@grafana/data`: an enum, a registry or a type. A
// Grafana upgrade that adds a value or a key fails `panelSpec.test.ts` or the type check.
// https://json-schema.org/understanding-json-schema/structuring#dollarref
import {
  type FieldColor,
  type FieldColorAssignment,
  fieldColorModeRegistry,
  type FieldColorSeriesByMode,
  MappingType,
  type RangeMapOptions,
  ReducerID,
  type RegexMapOptions,
  SpecialValueMatch,
  type SpecialValueOptions,
  type Threshold,
  type ThresholdsConfig,
  ThresholdsMode,
  type ValueMappingResult,
} from '@grafana/data';
import { object, type ValueSchema } from 'renderer/chartOptions';

/** The schema of an object with each key of `T`, a type of Grafana. */
export const objectOf = <T>(properties: Record<keyof T, ValueSchema>, required: Array<keyof T & string> = []) =>
  object(properties, required);

/** The schema of a string union of Grafana. A union has no values at run time, so the type check compares the keys. */
export const oneOf = <T extends string>(values: Record<T, true>): ValueSchema => ({ enum: Object.keys(values) });

const string: ValueSchema = { type: 'string' };
/** JSON has no `-Infinity`, so an open end is `null`. */
const numberOrNull: ValueSchema = { type: ['number', 'null'] };
const mappingResult: ValueSchema = { $ref: '#/$defs/mappingResult' };

/** The `options` of each type of value mapping. */
const MAPPING_OPTIONS: Record<MappingType, ValueSchema> = {
  [MappingType.ValueToText]: { type: 'object', additionalProperties: mappingResult },
  // `from` and `to` are not required: the dashboard API leaves out the `null` of an open end.
  [MappingType.RangeToText]: objectOf<RangeMapOptions>(
    { from: numberOrNull, to: numberOrNull, result: mappingResult },
    ['result']
  ),
  [MappingType.RegexToText]: objectOf<RegexMapOptions>({ pattern: string, result: mappingResult }, [
    'pattern',
    'result',
  ]),
  [MappingType.SpecialValue]: objectOf<SpecialValueOptions>(
    { match: { enum: Object.values(SpecialValueMatch) }, result: mappingResult },
    ['match', 'result']
  ),
};

const DEFS = {
  reducer: { enum: Object.values(ReducerID) },
  color: objectOf<FieldColor>(
    {
      // The registry and not `FieldColorModeId`: the enum has `palette-saturated`, which Grafana does not register.
      mode: { enum: fieldColorModeRegistry.list().map((mode) => mode.id) },
      fixedColor: string,
      gradientColorTo: string,
      seriesBy: oneOf<FieldColorSeriesByMode>({ last: true, min: true, max: true }),
      reverse: { type: 'boolean' },
      assignment: oneOf<FieldColorAssignment>({ seriesIndex: true, seriesName: true, value: true }),
    },
    ['mode']
  ),
  thresholds: objectOf<ThresholdsConfig>(
    {
      mode: { enum: Object.values(ThresholdsMode) },
      steps: {
        type: 'array',
        // `value` is not required: the dashboard API leaves out the `null` of the base step.
        items: objectOf<Threshold>({ value: numberOrNull, color: string, valueExpr: string, state: string }, ['color']),
      },
    },
    ['mode', 'steps']
  ),
  mappingResult: objectOf<ValueMappingResult>({
    text: string,
    color: string,
    icon: string,
    index: { type: 'integer' },
  }),
  mappings: {
    type: 'array',
    items: {
      ...object({ type: { enum: Object.values(MappingType) }, options: { type: 'object' } }, ['type', 'options']),
      // `if` and not `anyOf`: `anyOf` also gives the errors of the types that the mapping does not have.
      allOf: Object.entries(MAPPING_OPTIONS).map(([type, options]) => ({
        if: { properties: { type: { const: type } }, required: ['type'] },
        then: { properties: { options } },
      })),
    },
  },
  // The spec does not check the values of an override.
  override: {
    type: 'object',
    required: ['matcher', 'properties'],
    properties: {
      matcher: { type: 'object', required: ['id'], properties: { id: string } },
      properties: { type: 'array', items: { type: 'object', required: ['id'], properties: { id: string } } },
    },
  },
};

/** The checked-in file of the definitions. It is next to the panel specs, so a relative `$ref` finds it. */
export const COMMON_FILE = 'grafana-common.json';

/** A reference from a panel spec to a definition. */
export const common = (name: keyof typeof DEFS): ValueSchema => ({ $ref: `${COMMON_FILE}#/$defs/${name}` });

export const COMMON_SPEC = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: COMMON_FILE,
  title: 'Definitions of Grafana that the panel specs share',
  $defs: DEFS,
};
