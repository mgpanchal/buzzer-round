import type { Metadata } from 'next';
import { ImportPage } from '@/components/admin/QuestionList';
import { requireSignIn } from '@/lib/session';

export const metadata: Metadata = { title: 'Add from Excel' };

export default async function Import() {
  await requireSignIn();
  return <ImportPage />;
}
