'use client';

import { SupportStakeholderFormModel } from '@supportmanagement/services/support-errand-service';
import {
  type PbiEngagement,
  pbiOf,
  stakeholderName,
  withEngagements,
} from '@supportmanagement/services/support-pbi-service';
import { Building2 } from 'lucide-react';
import { FC } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type ChosenCompany,
  CompanyEngagementChoice,
} from '../company-engagements/company-engagement-choice.component';
import { BlockIntro } from './support-pbi-examination-block.component';

interface EngagementsBlockProps {
  person: SupportStakeholderFormModel;
  writable: boolean;
  onChange: (person: SupportStakeholderFormModel) => void;
}

export const EngagementsBlock: FC<EngagementsBlockProps> = ({ person, writable, onChange }) => {
  const { t } = useTranslation();
  const saved = pbiOf(person).engagements;

  const savedFor = (organizationNumber: string): PbiEngagement | undefined =>
    saved.find((engagement) => engagement.organizationNumber === organizationNumber);

  const asEngagement = (company: ChosenCompany): PbiEngagement => {
    const kept = savedFor(company.organizationNumber);
    return {
      organizationNumber: company.organizationNumber,
      name: company.name || kept?.name || '',
      roles: company.roles || kept?.roles || '',
    };
  };

  return (
    <div className="flex flex-col gap-8">
      <BlockIntro
        label={t('common:pbi_engagements.label')}
        description={t('common:pbi_engagements.description')}
        icon={<Building2 />}
      />

      <CompanyEngagementChoice
        partyId={person.externalId}
        personalNumber={person.personNumber}
        personName={stakeholderName(person)}
        chosen={saved.map((engagement) => engagement.organizationNumber)}
        writable={writable}
        onChange={(companies) => onChange(withEngagements(person, companies.map(asEngagement)))}
        textKey="common:pbi_engagements"
        dataCy={`pbi-engagements-${person.internalId}`}
      />
    </div>
  );
};
