import { AlertTriangle, CalendarCheck, Layers, Percent, Scale } from 'lucide-react'
import { HelpFormula, HelpTable, type ScreenHelpContent } from '../../ui/ScreenHelp'

/** R-8's «شرح الشاشة» — written for the end user, not for developers. */
export const R08_HELP: ScreenHelpContent = {
  title: 'الأشهر الخاصة',
  purpose: [
    'تستخدم هذه الشاشة لتغيير الساعات المطلوبة مؤقتاً خلال فترة محددة، مثل رمضان أو أي دوام مؤقت، بدون تغيير نمط الدوام الأساسي.',
    'كل فترة تُسجَّل هنا باسم «نافذة خاصة»، ويمكن تطبيقها على موقع كامل أو على نمط محدد.',
    'أثر الفترة على الرواتب وأثرها على الفوترة يُعالَج كلٌّ منهما بشكل منفصل.',
  ],
  terms: [
    {
      term: 'تجاوز الفوترة',
      icon: <Scale className="w-3.5 h-3.5" />,
      badges: [
        { label: 'يؤثر على الفوترة', tone: 'blue' },
        { label: 'لا يغيّر الرواتب تلقائياً', tone: 'amber' },
      ],
      what: 'تُفوتر هذه الفترة بقيمة خاصة بها، بدل الاعتماد على عقد العميل.',
      affects: 'الفوترة فقط. تغيير ساعات الرواتب في النافذة لا يغيّر الفوترة من تلقاء نفسه.',
      when: 'فقط عند وجود قرار تجاري منفصل مع العميل لهذه الفترة.',
      example: (
        <HelpTable
          head={['الحالة', 'طريقة الفوترة']}
          rows={[
            ['بدون تجاوز', 'حسب عقد العميل'],
            ['مع تجاوز', 'حسب القيمة المحددة لهذه النافذة'],
          ]}
        />
      ),
    },
    {
      term: 'غير مؤكدة',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
      badges: [
        { label: 'تنبيه إداري فقط', tone: 'amber' },
        { label: 'لا يوقف النافذة', tone: 'emerald' },
        { label: 'لا يوقف الحساب', tone: 'emerald' },
      ],
      what: 'العميل لم يؤكد طول النمط صراحةً بعد.',
      affects: 'لا. النافذة تبقى فعّالة والحساب يستمر كالمعتاد — العلامة للمتابعة فقط.',
      when: 'عندما تكون الساعات مبنية على تقدير ولم يصل تأكيد العميل بعد.',
    },
    {
      term: 'النسبة',
      icon: <Percent className="w-3.5 h-3.5" />,
      what: 'رقم تُضرب به الساعات المطلوبة، وليس عدد ساعات يُطرح منها.',
      example: <HelpFormula parts={['12 ساعة', '0.75']} result="9 ساعات" note="0.75 = 75% من الساعات المطلوبة" />,
    },
    {
      term: 'كل الأنماط',
      icon: <Layers className="w-3.5 h-3.5" />,
      what: 'إذا لم تختر نمطاً محدداً، يُطبَّق التغيير على كل الأنماط داخل الموقع المختار.',
      when: (
        <span className="inline-flex items-start gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-amber-900">
          <b>انتبه:</b> إذا كان القرار يخص مجموعة أو نمطاً واحداً فقط، اختر النمط ولا تتركه على كل الأنماط.
        </span>
      ),
    },
    {
      term: 'آخر يوم',
      icon: <CalendarCheck className="w-3.5 h-3.5" />,
      what: 'آخر يوم هو يوم مشمول فعلياً داخل الفترة.',
      example: <>إذا كانت الفترة تنتهي في <span className="num font-bold">09/03/2027</span>، فإن يوم <span className="num font-bold">09/03</span> نفسه داخل النافذة.</>,
    },
  ],
  warnings: [
    'ترك النمط بدون تحديد يعني أن التغيير سيشمل كل أنماط الموقع.',
    <><span className="num font-bold">0.75</span> تعني 75% من الساعات، وليست خصم 0.75 ساعة.</>,
    'تغيير وجه الرواتب لا يعني أن الفوترة ستتغير تلقائياً.',
    <>خيار <b>غير مؤكدة</b> لا يعطّل الحساب.</>,
    <><b>آخر يوم</b> مشمول فعلياً داخل المدة.</>,
  ],
}
