import { tr } from './ui'
export function Templates({ choose }: { choose: (text: string) => void }) {
  const templates = getTemplates()
  return (
    <div className="templates">
      {templates.map(([title, text]) => (
        <button key={title} onClick={() => choose(text ?? '')}>
          {title}
        </button>
      ))}
    </div>
  )
}
export function getTemplates() {
  return [
    [
      tr('تقييم فكرة', 'Evaluate an idea'),
      tr(
        'قيّم جدوى الفكرة والمخاطر والبدائل واقترح أصغر تجربة مفيدة.',
        'Assess feasibility, risks and alternatives. Propose a small experiment.',
      ),
    ],
    [
      tr('مراجعة الكود', 'Code review'),
      tr(
        'راجع الملفات المرفقة ورتّب المشكلات بحسب أثرها واقترح اختبارات.',
        'Review attached code, rank issues by impact and suggest tests.',
      ),
    ],
    [
      tr('مقارنة خيارات', 'Compare options'),
      tr(
        'قارن الخيارات بمعايير موحّدة واذكر أقوى اعتراض على التوصية.',
        'Compare options consistently and give the strongest counterargument.',
      ),
    ],
    [
      tr('تشخيص خطأ', 'Debug'),
      tr(
        'حدّد الأسباب المحتملة للخطأ وخطوات التحقق من كل سبب.',
        'List plausible causes and how to confirm each one.',
      ),
    ],
    [
      tr('مراجعة معمارية', 'Architecture'),
      tr(
        'راجع حدود المكونات وتدفق البيانات وقابلية التوسع.',
        'Review boundaries, data flow and scalability.',
      ),
    ],
    [
      tr('نقد خطة', 'Challenge a plan'),
      tr(
        'اختبر افتراضات الخطة وابحث عن حالات الفشل والأدلة التي قد تغيّر القرار.',
        'Challenge assumptions and identify failure cases and contrary evidence.',
      ),
    ],
    [
      tr('خطة تنفيذ', 'Implementation plan'),
      tr(
        'اكتب خطة تنفيذ واضحة تشمل الملفات والتغييرات والاختبارات ومعايير القبول.',
        'Plan the files, edits, tests and acceptance criteria.',
      ),
    ],
  ]
}
