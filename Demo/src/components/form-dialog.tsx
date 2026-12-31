import { type ComponentProps, type ReactNode, useState } from 'react';
import { ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useAction } from '@/hooks/use-action';

/** A button that opens a form. It closes when the action succeeds, and shows the API's answer when it doesn't. */
export function FormDialog({ trigger, title, description, submit, success, action, children, ...button }: {
  trigger: ReactNode;
  title: string;
  description?: ReactNode;
  /** The submit button's text. */
  submit: string;
  success: string;
  action: (form: HTMLFormElement) => Promise<unknown>;
  children: ReactNode;
} & Omit<ComponentProps<typeof Button>, 'title' | 'action'>) {
  const [open, setOpen] = useState(false);
  const { busy, error, run, setError } = useAction();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(undefined);
      }}
    >
      <DialogTrigger asChild>
        <Button {...button}>{trigger}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        <form
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            void run(async () => {
              await action(form);
              setOpen(false);
            }, success);
          }}
        >
          {children}
          <ErrorNote error={error} />
          <Button type="submit" disabled={busy}>{submit}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
