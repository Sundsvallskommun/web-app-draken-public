import { Warning, WarningType } from '@common/data-contracts/supportmanagement/data-contracts';
import { Alert, FormControl, FormErrorMessage, FormLabel, Icon, Select } from '@sk-web-gui/react';
import { LabelTreePicker } from '@supportmanagement/components/support-errand-basics-form/LabelTreePicker';
import { TriangleAlert } from 'lucide-react';

import { HandoverAutoSuggestIndicator } from './handover-auto-suggest-indicator.component';
import {
  bestEffortDisplayPath,
  findPickedBestEffortCandidate,
  HandoverBestEffortCandidate,
} from './handover-label-suggestion';
import { SupportHandoverState } from './use-support-handover';

const warningText = (warning: Warning): string => {
  if (warning.type === WarningType.PARAMETER_SCHEMA_MISMATCH) {
    return `Parametern "${warning.key}" kan inte mappas: ${
      warning.detail ?? 'schemat saknas hos den mottagande draken'
    }`;
  }
  if (warning.type === WarningType.ROLE_NOT_IN_TARGET) {
    return `Rollen "${warning.value}" finns inte hos den mottagande draken och kommer inte att kopieras.`;
  }
  return warning.detail ?? 'Varning';
};

const WarningBanners: React.FC<{ warnings: Warning[] }> = ({ warnings }) => {
  if (!warnings.length) {
    return null;
  }
  return (
    <div className="flex flex-col gap-8 mb-12">
      {warnings.map((warning, index) => (
        <Alert key={`warning-${index}`} type="warning" data-cy="handover-warning">
          <Alert.Icon />
          <Alert.Content>
            <Alert.Content.Description>{warningText(warning)}</Alert.Content.Description>
          </Alert.Content>
        </Alert>
      ))}
    </div>
  );
};

const candidateOptionText = (
  candidate: HandoverBestEffortCandidate,
  candidates: HandoverBestEffortCandidate[]
): string => {
  const displayPath = bestEffortDisplayPath(candidate);
  const sameDisplayPath = candidates.some(
    (other) => other.id !== candidate.id && bestEffortDisplayPath(other) === displayPath
  );
  return sameDisplayPath && candidate.resourcePath ? `${displayPath} (${candidate.resourcePath})` : displayPath;
};

const HandoverBestEffortChoice: React.FC<{ handover: SupportHandoverState }> = ({ handover }) => {
  const candidates = handover.labelBestEffort?.candidates ?? [];
  const picked = findPickedBestEffortCandidate(candidates, handover.targetLabels);

  return (
    <FormControl
      id="handover-best-effort"
      className="w-full"
      invalid={handover.labelChoiceRejected}
      data-cy="handover-best-effort"
    >
      <div className="flex items-center gap-8 text-warning-text-primary" data-cy="handover-best-effort-warning">
        <Icon icon={<TriangleAlert />} size={16} aria-hidden />
        <span>
          Kategoriseringen kunde inte matchas entydigt hos mottagaren – välj vilken kategori och ärendetyp som avses.
        </span>
      </div>
      {candidates.length > 0 && (
        <>
          <FormLabel className="font-semibold mt-8">Närmaste alternativ</FormLabel>
          <Select
            className="w-full"
            data-cy="handover-best-effort-select"
            aria-label="Välj bland närmaste alternativ"
            value={picked?.id ?? ''}
            onChange={(event) => {
              const candidate = candidates.find((c) => c.id === event.target.value);
              handover.setTargetLabels(candidate?.path ?? []);
            }}
          >
            <Select.Option value="">Välj alternativ</Select.Option>
            {candidates.map((candidate) => (
              <Select.Option key={candidate.id} value={candidate.id}>
                {candidateOptionText(candidate, candidates)}
              </Select.Option>
            ))}
          </Select>
        </>
      )}
      {handover.labelChoiceRejected && (
        <FormErrorMessage data-cy="handover-best-effort-error">
          Mottagaren kräver ett val av kategori och ärendetyp. Välj ett alternativ och försök igen.
        </FormErrorMessage>
      )}
    </FormControl>
  );
};

/**
 * Placeholder shown in the "Så ska ärendet registreras hos mottagaren" section before a receiving
 * namespace is chosen: the same two selects as the two-level mapping, disabled, so the modal keeps its
 * layout and the user sees what will be asked once a target is selected.
 */
export const HandoverClassificationPlaceholder: React.FC = () => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-24" data-cy="handover-classification-placeholder">
    <FormControl id="handover-category-placeholder" className="w-full">
      <FormLabel className="font-semibold">Kategori</FormLabel>
      <Select className="w-full" disabled value="" aria-label="Välj kategori">
        <Select.Option value="">Välj kategori</Select.Option>
      </Select>
    </FormControl>
    <FormControl id="handover-type-placeholder" className="w-full">
      <FormLabel className="font-semibold">Ärendetyp</FormLabel>
      <Select className="w-full" disabled value="" aria-label="Välj ärendetyp">
        <Select.Option value="">Välj ärendetyp</Select.Option>
      </Select>
    </FormControl>
  </div>
);

/**
 * Step 2 – the namespace-bound fields that must be mapped for the receiving namespace (the only part of
 * the handover that differs from the MEX forward): preview warnings, classification and contact reason.
 * Three-level namespaces classify via the label tree, two-level via category/type – just like the
 * registration view. The errand summary and the message are rendered by the modal itself, shared with
 * the MEX forward.
 */
export const HandoverReview: React.FC<{ handover: SupportHandoverState }> = ({ handover }) => {
  const { preview } = handover;
  if (!preview) {
    return null;
  }

  // Display names for the target category/type, resolved from the target namespace metadata (the
  // preview only returns technical names). Falls back to the technical name when there is no match.
  const targetCategories = handover.targetMetadata?.categories ?? [];
  const categoryDisplayName = (name: string) =>
    targetCategories.find((category) => category.name === name)?.displayName || name;
  const typeDisplayName = (categoryName: string, typeName: string) =>
    targetCategories.find((category) => category.name === categoryName)?.types?.find((type) => type.name === typeName)
      ?.displayName || typeName;

  const mappingRequired = preview.mappingRequired;
  const warnings = preview.warnings ?? [];

  const classificationMapping = mappingRequired?.classification;
  const contactReasonMapping = mappingRequired?.contactReason;
  const typeCandidates = classificationMapping?.candidates?.[handover.mapping.category] ?? [];
  // Category and type are required when the target offers categories, as `requiredMappingsAnswered` checks.
  const classificationRequiredMark = Object.keys(classificationMapping?.candidates ?? {}).length > 0 ? '*' : '';

  let classification: React.ReactNode;
  if (handover.targetUsesLabels) {
    classification = handover.targetMetadata ? (
      <div className="w-full flex flex-col gap-16">
        {handover.labelBestEffort && <HandoverBestEffortChoice handover={handover} />}
        <div className="w-full flex gap-20" data-cy="handover-labels">
          <LabelTreePicker
            labelStructure={handover.targetMetadata.labels?.labelStructure}
            value={handover.targetLabels}
            onChange={handover.setTargetLabels}
            metadata={handover.targetMetadata}
            fallbackLabels={{ first: 'Kategori*', second: 'Ärendetyp*' }}
            labelAddons={
              handover.labelSuggestionPicked
                ? { first: <HandoverAutoSuggestIndicator matchReason={handover.labelSuggestion?.matchReason} /> }
                : undefined
            }
          />
        </div>
      </div>
    ) : (
      <HandoverClassificationPlaceholder />
    );
  } else if (classificationMapping) {
    classification = (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
        <FormControl id="handover-category" className="w-full">
          <div className="flex items-center gap-8">
            <FormLabel className="font-semibold">Kategori{classificationRequiredMark}</FormLabel>
            {classificationMapping.suggestedCategory &&
              handover.mapping.category === classificationMapping.suggestedCategory && <HandoverAutoSuggestIndicator />}
          </div>
          <Select
            className="w-full"
            data-cy="handover-category-select"
            aria-label="Välj kategori"
            value={handover.mapping.category}
            onChange={(event) => {
              handover.setMappingCategory(event.target.value);
              handover.setMappingType('');
            }}
          >
            <Select.Option value="">Välj kategori</Select.Option>
            {Object.keys(classificationMapping.candidates || {}).map((category) => (
              <Select.Option key={category} value={category}>
                {categoryDisplayName(category)}
              </Select.Option>
            ))}
          </Select>
        </FormControl>
        <FormControl id="handover-type" className="w-full">
          <FormLabel className="font-semibold">Ärendetyp{classificationRequiredMark}</FormLabel>
          <Select
            className="w-full"
            data-cy="handover-type-select"
            aria-label="Välj ärendetyp"
            disabled={!handover.mapping.category}
            value={handover.mapping.type}
            onChange={(event) => handover.setMappingType(event.target.value)}
          >
            <Select.Option value="">Välj ärendetyp</Select.Option>
            {typeCandidates.map((type) => (
              <Select.Option key={type} value={type}>
                {typeDisplayName(handover.mapping.category, type)}
              </Select.Option>
            ))}
          </Select>
        </FormControl>
      </div>
    );
  } else {
    classification = <HandoverClassificationPlaceholder />;
  }

  return (
    <div className="flex flex-col gap-16" data-cy="handover-review">
      <WarningBanners warnings={warnings} />

      {classification}

      {contactReasonMapping && contactReasonMapping.candidates.length > 0 && (
        <FormControl id="handover-contactreason" className="w-full md:w-1/2 md:pr-12">
          <div className="flex items-center gap-8">
            {/* Shown only when there are candidates, which is exactly when an answer is required. */}
            <FormLabel className="font-semibold">Kontaktorsak*</FormLabel>
            {contactReasonMapping.suggested && handover.mapping.contactReason === contactReasonMapping.suggested && (
              <HandoverAutoSuggestIndicator />
            )}
          </div>
          <Select
            className="w-full"
            data-cy="handover-contactreason-select"
            aria-label="Välj kontaktorsak"
            value={handover.mapping.contactReason}
            onChange={(event) => handover.setMappingContactReason(event.target.value)}
          >
            <Select.Option value="">Välj kontaktorsak</Select.Option>
            {contactReasonMapping.candidates.map((reason) => (
              <Select.Option key={reason} value={reason}>
                {reason}
              </Select.Option>
            ))}
          </Select>
        </FormControl>
      )}
    </div>
  );
};
