import { z } from 'zod'

export type JsonSchemaObject = {
  type: 'object'
  properties?: Record<string, JsonSchemaProperty>
  required?: string[]
  [key: string]: unknown
}

export type JsonSchemaProperty = {
  type?: string | string[]
  description?: string
  enum?: unknown[]
  items?: JsonSchemaProperty
  anyOf?: JsonSchemaProperty[]
  default?: unknown
  [key: string]: unknown
}

// io: 'input' keeps fields that have a default optional for the model.
// $schema is dropped: some providers reject it inside tool parameters.
export const toJsonSchema = (schema: z.ZodObject): JsonSchemaObject => {
  const { $schema: _ignored, ...jsonSchema } = z.toJSONSchema(schema, {
    io: 'input',
  })
  return jsonSchema as JsonSchemaObject
}
