import { Controller, type UseFormReturn } from 'react-hook-form';
import { Checkbox } from '../ui/kit';
import { PhoneField } from './form-fields';
import { internationalPhoneRules } from './form-utils';

type ContactValues = { phone: string; whatsapp: string };

// Phone and WhatsApp for the profile and user forms. While the two numbers are
// the same, the WhatsApp field is hidden and the form saves the phone for both
// (withSameWhatsapp).
export function ContactFields<T extends ContactValues>({
    form,
    samePhone,
    onSamePhoneChange,
}: {
    form: UseFormReturn<T>;
    samePhone: boolean;
    onSamePhoneChange: (samePhone: boolean) => void;
}) {
    const { control, formState } = form as unknown as UseFormReturn<ContactValues>;
    return (
        <>
            <Controller
                name="phone"
                control={control}
                rules={internationalPhoneRules('Phone')}
                render={({ field }) => (
                    <PhoneField
                        name={field.name}
                        label="Phone"
                        value={field.value}
                        onChange={field.onChange}
                        error={formState.errors.phone?.message}
                    />
                )}
            />
            <div className="-mt-4 mb-2">
                <Checkbox
                    checked={samePhone}
                    onChange={(event) => onSamePhoneChange(event.target.checked)}>
                    My WhatsApp number is the same
                </Checkbox>
            </div>
            {!samePhone && (
                <Controller
                    name="whatsapp"
                    control={control}
                    rules={internationalPhoneRules('WhatsApp')}
                    shouldUnregister
                    render={({ field }) => (
                        <PhoneField
                            name={field.name}
                            label="WhatsApp"
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            error={formState.errors.whatsapp?.message}
                        />
                    )}
                />
            )}
        </>
    );
}
