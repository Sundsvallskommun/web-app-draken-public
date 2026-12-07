import { FormControl, FormLabel, Input } from '@sk-web-gui/react';
import {
  EXTERNAL_CASE_REGISTRATION_NUMBER_DISPLAY_NAME,
  EXTERNAL_CASE_REGISTRATION_NUMBER_KEY,
  getErrandParameterValue,
  isSupportErrandLocked,
  lacksRequiredExternalCaseRegistrationNumber,
  requiresExternalCaseRegistrationNumber,
  SupportErrand,
  upsertErrandParameter,
} from '@supportmanagement/services/support-errand-service';
import {
  getSupportErrandProcess,
  supportProcessIsPastReview,
} from '@supportmanagement/services/support-process-service';
import { FC } from 'react';
import { useFormContext, UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

/**
 * The number from an external municipality registry, saved as an errand parameter.
 * An external municipality errand shows it at every step and cannot leave the review without it
 * (the process step button waits for it). After the review the number is locked, like the municipality
 * unless it never got one: an errand that slipped past without it is held by the process, and the
 * handler has to be able to fill it in. Whether it got one is read off the errand as saved, so the field does
 * not lock itself on the first character typed into it. An inspection asks for it too, since the process prints
 * it on the protocol it files when the investigation is completed and stops without it.
 */
export const ExternalCaseRegistrationNumberInput: FC<{ supportErrand: SupportErrand }> = ({ supportErrand }) => {
  const { t } = useTranslation();
  const { watch, setValue, getValues }: UseFormReturn<SupportErrand> = useFormContext();
  const parameters = watch('parameters');
  const process = getSupportErrandProcess(supportErrand);
  const numberStandsAfterTheReview =
    supportProcessIsPastReview(process) && !lacksRequiredExternalCaseRegistrationNumber(supportErrand.parameters);

  if (!requiresExternalCaseRegistrationNumber(parameters)) {
    return null;
  }

  const label = t('common:basics_tab.external_case_registration_number.title');

  return (
    <div className="flex my-24 gap-24">
      <div className="flex gap-xl w-1/2">
        <FormControl id="externalCaseRegistrationNumber" className="w-full" required>
          <FormLabel>{label}</FormLabel>
          <Input
            value={getErrandParameterValue(parameters, EXTERNAL_CASE_REGISTRATION_NUMBER_KEY)}
            onChange={(e) => {
              setValue(
                'parameters',
                upsertErrandParameter(
                  getValues('parameters'),
                  EXTERNAL_CASE_REGISTRATION_NUMBER_KEY,
                  e.target.value,
                  EXTERNAL_CASE_REGISTRATION_NUMBER_DISPLAY_NAME
                ),
                { shouldDirty: true }
              );
            }}
            disabled={isSupportErrandLocked(supportErrand) || numberStandsAfterTheReview}
            placeholder={t('common:basics_tab.external_case_registration_number.placeholder')}
            data-cy="external-case-registration-number-input"
            className="w-full"
            size="md"
          />
        </FormControl>
      </div>
    </div>
  );
};
