export interface TemplateSelector {
  identifier?: string;
  content?: string;
  parameters?: { [key: string]: string } | { [key: string]: Object };
  /** Which municipality's copy of the template to render. Left out, the render goes to the draken's own. */
  municipalityId?: string;
}

export interface Render {
  output: string;
}

export interface Template {
  identifier: string;
  name: string;
  description: string;
  version?: string;
  metadata: {
    key: string;
    value: string;
  }[];
  defaultValues: {
    fieldName: string;
    value: string;
  }[];
  content: string;
}
