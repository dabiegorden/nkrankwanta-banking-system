import { useId, type ComponentProps, type ReactNode } from "react"

import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

type BaseProps = {
  label: string
  error?: string
  description?: ReactNode
  required?: boolean
  className?: string
}

function useFieldIds(error?: string, description?: ReactNode) {
  const id = useId()
  const describedBy = [description ? `${id}-desc` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined
  return { id, describedBy }
}

function Label({ htmlFor, label, required }: { htmlFor: string; label: string; required?: boolean }) {
  return (
    <FieldLabel htmlFor={htmlFor}>
      {label}
      {required && (
        <span aria-hidden="true" className="text-primary">
          *
        </span>
      )}
    </FieldLabel>
  )
}

function Messages({ id, error, description }: { id: string; error?: string; description?: ReactNode }) {
  return (
    <>
      {description && <FieldDescription id={`${id}-desc`}>{description}</FieldDescription>}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </>
  )
}

export function TextField({
  label,
  error,
  description,
  required,
  className,
  ...props
}: BaseProps & Omit<ComponentProps<"input">, "className">) {
  const { id, describedBy } = useFieldIds(error, description)
  return (
    <Field data-invalid={!!error || undefined} className={className}>
      <Label htmlFor={id} label={label} required={required} />
      <Input id={id} aria-invalid={!!error || undefined} aria-describedby={describedBy} aria-required={required} className="h-9" {...props} />
      <Messages id={id} error={error} description={description} />
    </Field>
  )
}

export function TextareaField({
  label,
  error,
  description,
  required,
  className,
  ...props
}: BaseProps & Omit<ComponentProps<"textarea">, "className">) {
  const { id, describedBy } = useFieldIds(error, description)
  return (
    <Field data-invalid={!!error || undefined} className={className}>
      <Label htmlFor={id} label={label} required={required} />
      <Textarea id={id} aria-invalid={!!error || undefined} aria-describedby={describedBy} aria-required={required} {...props} />
      <Messages id={id} error={error} description={description} />
    </Field>
  )
}

export type SelectOption = { value: string; label: string; disabled?: boolean }

export function SelectField({
  label,
  error,
  description,
  required,
  className,
  options,
  placeholder,
  ...props
}: BaseProps & Omit<ComponentProps<"select">, "className" | "size"> & { options: SelectOption[]; placeholder?: string }) {
  const { id, describedBy } = useFieldIds(error, description)
  return (
    <Field data-invalid={!!error || undefined} className={className}>
      <Label htmlFor={id} label={label} required={required} />
      <NativeSelect
        id={id}
        aria-invalid={!!error || undefined}
        aria-describedby={describedBy}
        aria-required={required}
        className="w-full [&>select]:h-9"
        {...props}
      >
        {placeholder !== undefined && <NativeSelectOption value="">{placeholder}</NativeSelectOption>}
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Messages id={id} error={error} description={description} />
    </Field>
  )
}

export function CheckboxField({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
  className,
}: {
  label: string
  description?: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <Field orientation="horizontal" className={cn("items-start", className)}>
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} disabled={disabled} className="mt-0.5" />
      <div className="flex flex-col gap-0.5">
        <FieldLabel htmlFor={id} className="font-normal">
          {label}
        </FieldLabel>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
    </Field>
  )
}

/** Two-column responsive grid for form fields. */
export function FormGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-4 sm:grid-cols-2", className)}>{children}</div>
}
