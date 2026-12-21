import type { ParseArgsOptionDescriptor } from 'node:util'
import type { JsonSchemaObject, JsonSchemaProperty } from '@agent-messenger-tools/core'

export type FieldKind = 'string' | 'number' | 'boolean' | 'array'

export type Field = {
  key: string
  flag: string
  kind: FieldKind
  nullable: boolean
  required: boolean
  description?: string
  choices?: unknown[]
  default?: unknown
}

export const toKebab = (value: string) =>
  value.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`).replace(/_/g, '-')

const kindOf = (types: string[]): FieldKind => {
  if (types.includes('array')) return 'array'
  if (types.includes('boolean')) return 'boolean'
  if (types.includes('number') || types.includes('integer')) return 'number'
  return 'string'
}

// Flattens one property of the tool's JSON Schema (zod's output) into the
// facts a flag needs: its kind, whether null is allowed, enum choices.
const describe = (key: string, prop: JsonSchemaProperty, required: boolean): Field => {
  const variants = prop.anyOf ?? [prop]
  const types = variants.flatMap((variant) =>
    variant.type === undefined ? [] : [variant.type].flat(),
  )
  const choices = variants.find((variant) => variant.enum)?.enum
  return {
    key,
    flag: toKebab(key),
    kind: kindOf(types.filter((type) => type !== 'null')),
    nullable: types.includes('null'),
    required,
    description: prop.description ?? variants.find((v) => v.description)?.description,
    choices,
    default: prop.default,
  }
}

export const fieldsOf = (schema: JsonSchemaObject): Field[] => {
  const required = new Set(schema.required ?? [])
  return Object.entries(schema.properties ?? {}).map(([key, prop]) =>
    describe(key, prop, required.has(key)),
  )
}

export const parseArgsOptions = (fields: Field[]) =>
  Object.fromEntries(
    fields.map((field): [string, ParseArgsOptionDescriptor] => [
      field.flag,
      field.kind === 'boolean'
        ? { type: 'boolean' }
        : { type: 'string', multiple: field.kind === 'array' },
    ]),
  )

const coerceScalar = (field: Field, raw: string): unknown => {
  if (field.nullable && raw === 'null') return null
  if (field.kind === 'number') {
    const value = Number(raw)
    // Left as a string so schema validation reports it.
    return raw.trim() !== '' && Number.isFinite(value) ? value : raw
  }
  return raw
}

// Turns parsed flags back into the tool's param object. Validation is left
// to the tool's zod schema, which also applies defaults.
export const toParams = (
  fields: Field[],
  values: Record<string, string | boolean | (string | boolean)[] | undefined>,
) => {
  const params: Record<string, unknown> = {}
  for (const field of fields) {
    const value = values[field.flag]
    if (value === undefined) continue
    if (field.kind === 'array') {
      // --allow ViewChannel --allow SendMessages, or --allow ViewChannel,SendMessages
      params[field.key] = [value]
        .flat()
        .flatMap((item) => String(item).split(','))
        .map((item) => item.trim())
        .filter(Boolean)
    } else if (field.kind === 'boolean') {
      params[field.key] = value
    } else {
      params[field.key] = coerceScalar(field, String(value))
    }
  }
  return params
}

export const fieldHelp = (field: Field) => {
  const type =
    field.kind === 'boolean'
      ? ''
      : field.choices
        ? ` <${field.choices.join('|')}>`
        : ` <${field.kind === 'array' ? 'list' : field.kind}>`
  const notes = [
    field.required ? 'required' : undefined,
    field.default !== undefined ? `default: ${JSON.stringify(field.default)}` : undefined,
    field.nullable ? '"null" clears' : undefined,
    field.kind === 'boolean' ? `--no-${field.flag} for false` : undefined,
  ].filter(Boolean)
  return `  --${field.flag}${type}${field.description ? `  ${field.description}` : ''}${
    notes.length ? ` (${notes.join(', ')})` : ''
  }`
}
