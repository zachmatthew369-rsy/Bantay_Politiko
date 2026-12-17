import { useEffect, useState, type FormEvent } from 'react';
import { ImagePlus, Images } from 'lucide-react';
import { formatProjectAmount, type GovernmentProject } from '../../data/transparency';
import { ProjectProgress, RecordDates, RecordDialog, SourceLink } from '../TransparencyRecords';

export function ProjectTrackerModal({ project, officials, onClose }: {
  project: GovernmentProject | null;
  officials: { id: string; name: string; role: string }[];
  onClose: () => void;
}) {
  const [media, setMedia] = useState<{ id: string; name: string; type: string }[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [inputKey, setInputKey] = useState(0);
  useEffect(() => {
    if (!project) return;
    let active = true;
    setMedia([]); setFile(null); setMessage('');
    fetch(`/api/project-reports/media?projectId=${encodeURIComponent(project.id)}`)
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(data => { if (active) setMedia(data.media); })
      .catch(() => { if (active) setMessage('Project media could not be loaded.'); });
    return () => { active = false; };
  }, [project?.id]);

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!project || !file || busy) return;
    if (file.size > 5 * 1024 * 1024) { setMessage('Please choose a file no larger than 5 MB.'); return; }
    setBusy(true); setMessage('');
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('The file could not be read.'));
        reader.readAsDataURL(file);
      });
      const response = await fetch('/api/project-reports/media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: project.id, name: file.name, data }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not upload the file.');
      setMedia(previous => [result.media, ...previous]);
      setFile(null); setInputKey(previous => previous + 1);
      setMessage('Your media was added to this project.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not upload the file.'); }
    finally { setBusy(false); }
  }
  if (!project) return null;

  const facts = [
    ['Location', project.location],
    ['Sector', project.sector],
    ['Implementing or funding agency', project.agency],
    ['Contract ID', project.contractId],
    ['Contractor', project.contractor],
    [project.amountLabel ?? 'Project amount', formatProjectAmount(project)],
  ].filter(([, value]) => value);

  return (
    <RecordDialog title={project.title} onClose={onClose}>
      <section aria-labelledby="project-media-title" className="space-y-3">
        <div><h3 id="project-media-title" className="text-sm font-bold text-slate-900">Project images &amp; videos</h3><p className="mt-1 text-xs leading-5 text-slate-500">Public contributions are not verified project records. Please only upload media you have permission to share.</p></div>
        {media.length > 0 ? <div className="grid gap-3 sm:grid-cols-2">{media.map(item => <figure key={item.id} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">{item.type.startsWith('image/') ? <img src={`/api/project-reports/media/${item.id}`} alt={item.name} className="aspect-video w-full object-contain" loading="lazy" /> : <video src={`/api/project-reports/media/${item.id}`} controls preload="metadata" className="aspect-video w-full bg-slate-950" aria-label={item.name} />}<figcaption className="break-all bg-white px-3 py-2 text-xs text-slate-600">{item.name} · Community upload</figcaption></figure>)}</div> : <div className="flex min-h-36 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center"><Images className="size-7 text-slate-400" aria-hidden="true"/><p className="mt-2 text-sm font-semibold text-slate-700">No project media yet</p><p className="mt-1 text-xs text-slate-500">Be the first to add a photo or video.</p></div>}
        <form onSubmit={upload} className="rounded-xl border border-slate-200 p-4"><label className="block text-sm font-semibold text-slate-800" htmlFor="project-media-file">Add an image or video</label><p className="mt-1 text-xs leading-5 text-slate-500">JPEG, PNG, WebP, MP4 or WebM, up to 5 MB. Uploads are public and are not verified by officials.</p><div className="mt-3 flex flex-wrap items-center gap-3"><input key={inputKey} id="project-media-file" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" onChange={event => setFile(event.target.files?.[0] || null)} className="min-w-0 flex-1 text-xs text-slate-600"/><button type="submit" disabled={!file || busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-800 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50"><ImagePlus className="size-4" aria-hidden="true"/>{busy ? 'Uploading…' : 'Add media'}</button></div></form>
        {message && <p role="status" className="text-sm text-blue-800">{message}</p>}
      </section>
      <section className="rounded-2xl bg-blue-50 p-4" aria-label="Project progress">
        <h3 className="mb-2 text-sm font-bold text-blue-950">Publisher-reported progress</h3>
        <ProjectProgress project={project} />
      </section>
      <dl className="grid gap-4 sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs font-medium text-slate-600">{label}</dt>
            <dd className="mt-1 break-words text-sm font-semibold text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      {officials.length > 0 && (
        <section aria-label="Documented official involvement">
          <h3 className="text-sm font-bold">Documented official involvement</h3>
          <ul className="mt-2 space-y-2 text-sm text-slate-700">
            {officials.map(({ id, name, role }) => (
              <li key={id}><strong>{name}</strong><p>{role}</p></li>
            ))}
          </ul>
        </section>
      )}
      <div className="border-t border-slate-200 pt-2">
        <SourceLink source={project.source} />
        <RecordDates source={project.source} />
      </div>
    </RecordDialog>
  );
}
