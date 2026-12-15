import { Select } from '@sk-web-gui/react';
import { FC } from 'react';

export interface AttachmentPurposeOption {
  id: string;
  label: string;
  group?: string;
}

interface PurposeGroup {
  group?: string;
  purposes: AttachmentPurposeOption[];
}

const groupsOf = (purposes: readonly AttachmentPurposeOption[]): PurposeGroup[] =>
  purposes.reduce<PurposeGroup[]>((groups, purpose) => {
    const current = groups[groups.length - 1];
    const belongsToCurrent = current && current.group === purpose.group;

    return belongsToCurrent
      ? [...groups.slice(0, -1), { ...current, purposes: [...current.purposes, purpose] }]
      : [...groups, { group: purpose.group, purposes: [purpose] }];
  }, []);

const PurposeOptions: FC<{ purposes: readonly AttachmentPurposeOption[] }> = ({ purposes }) => (
  <>
    {purposes.map((purpose) => (
      <Select.Option key={purpose.id} value={purpose.id}>
        {purpose.label}
      </Select.Option>
    ))}
  </>
);

export const AttachmentPurposeOptions: FC<{ purposes: readonly AttachmentPurposeOption[] }> = ({ purposes }) => (
  <>
    {groupsOf(purposes).map((entry) =>
      entry.group ? (
        <Select.Optgroup key={entry.group} label={entry.group}>
          <PurposeOptions purposes={entry.purposes} />
        </Select.Optgroup>
      ) : (
        <PurposeOptions key="ungrouped" purposes={entry.purposes} />
      )
    )}
  </>
);
