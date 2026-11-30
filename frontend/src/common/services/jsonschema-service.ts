import { ApiResponse, apiService } from '@common/services/api-service';
import type { RJSFSchema, UiSchema } from '@rjsf/utils';

export type JsonSchemaResponse = {
  id: string;
  name: string;
  version: string;
  value: RJSFSchema;
  description?: string;
  created?: string;
};

export type UiSchemaResponse = {
  id: string;
  value: UiSchema;
  description?: string;
  created?: string;
};

/** The jsonschema service publishes nothing under the name or id asked for. */
export const isNotFound = (error: unknown): boolean =>
  (error as { response?: { status?: number } })?.response?.status === 404;

export const getSchema = (municipalityId: string, schemaId: string): Promise<ApiResponse<JsonSchemaResponse>> => {
  const url = `${municipalityId}/schemas/${schemaId}`;
  return apiService
    .get<ApiResponse<JsonSchemaResponse>>(url)
    .then((res) => res.data)
    .catch((e) => {
      console.error('Something went wrong when fetching schema for id:', schemaId);
      throw e;
    });
};

export const getLatestSchema = (
  municipalityId: string,
  schemaName: string
): Promise<ApiResponse<JsonSchemaResponse>> => {
  const url = `${municipalityId}/schemas/${schemaName}/latest`;

  return apiService
    .get<ApiResponse<JsonSchemaResponse>>(url)
    .then((res) => res.data)
    .catch((e) => {
      if (!isNotFound(e)) {
        console.error('Something went wrong when fetching latest schema for schemaName:', schemaName);
      }
      throw e;
    });
};

/** A schema that is filled in by code rather than rendered as a form has no UI schema, so a 404 is an answer. */
export const getUiSchema = (municipalityId: string, schemaId: string): Promise<ApiResponse<UiSchemaResponse>> => {
  const url = `${municipalityId}/schemas/${schemaId}/ui-schema`;

  return apiService
    .get<ApiResponse<UiSchemaResponse>>(url)
    .then((res) => res.data)
    .catch((e) => {
      if (!isNotFound(e)) {
        console.error('Something went wrong when fetching UI schema for schemaId:', schemaId);
      }
      throw e;
    });
};
