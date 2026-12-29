import { type ComponentProps, type ReactNode, useState } from 'react';
import { ErrorNote } from '@/components/states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/field';
import { useAction } from '@/hooks/use-action';

/** Asks before an action that can't be undone, optionally with a note. Stays open if it fails. */
export function ConfirmButton({ title, description, action, success, note, noteRequired, children, ...button }: {
  title: string;
  description: ReactNode;
  action: (note?: string) => Promise<unknown>;
  success: string;
  /** Label of a note sent with the action. */
  note?: string;
  noteRequired?: boolean;
} & Omit<ComponentProps<typeof Button>, 'title'>) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const { busy, error, run, setError } = useAction();

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(undefined);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button {...button}>{children}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {note && (
          <Field label={note} hint={noteRequired ? 'Up to 500 characters.' : 'Optional, up to 500 characters.'}>
            {(id) => <Textarea id={id} value={text} maxLength={500} onChange={(event) => setText(event.target.value)} />}
          </Field>
        )}
        <ErrorNote error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <Button
            disabled={busy || (noteRequired && !text.trim())}
            onClick={() =>
              void run(async () => {
                await action(text.trim() || undefined);
                setOpen(false);
                setText('');
              }, success)
            }
          >
            {children}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
