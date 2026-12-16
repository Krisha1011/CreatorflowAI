import { Megaphone, Plus, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  ErrorState,
  Field,
  FormGrid,
  Input,
  PageHeader,
  ProgressBar,
  Select,
  SkeletonCard,
  Textarea,
} from '@/components/ui'
import { useActiveBrand, useCampaigns } from '@/lib/queries'
import { CAMPAIGN_OBJECTIVES, type Campaign } from '@/lib/types'
import { CreateTabs } from '@/features/studio/CreateTabs'
import { CampaignWizard, type CampaignWizardValues } from './CampaignWizard'
import { CampaignStatusTag, campaignProgress, channelsLabel } from './shared'
import { Arrow } from '@/components/ui/Arrow'

function CampaignCard({ c }: { c: Campaign }) {
  const pct = campaignProgress(c)
  return (
    <Card className="flex flex-col">
      <div>
        <CampaignStatusTag status={c.status} />
      </div>
      <h3 className="mt-2.5 mb-1 text-[14px] font-bold">
        <Link to={`/campaigns/${c.id}`} className="text-ink no-underline hover:text-primary-ink">
          {c.name}
        </Link>
      </h3>
      <p className="m-0 line-clamp-2 text-[12.5px] text-muted">{c.audience_message}</p>
      <ProgressBar label="Campaign progress" value={pct} valueLabel={`${Math.round(pct)}%`} />
      <p className="mt-2 mb-0 text-[11.5px] text-muted">
        {c.planned_count} content pieces · {channelsLabel(c.channels)}
      </p>
      <Link
        to={`/campaigns/${c.id}`}
        className="mt-3 self-start text-[12.5px] font-bold text-primary-ink no-underline"
        aria-label={`Open ${c.name}`}
      >
        Open campaign <Arrow />
      </Link>
    </Card>
  )
}

/** The prototype's "Campaign brief builder": a quick start that opens the wizard prefilled. */
function BriefBuilder({ onStart }: { onStart: (prefill: Partial<CampaignWizardValues>) => void }) {
  const { brand } = useActiveBrand()
  const [name, setName] = useState('')
  const [objective, setObjective] = useState<CampaignWizardValues['objective']>('Brand awareness')
  const [audience, setAudience] = useState('')
  return (
    <Card>
      <CardTitle
        title="Start your first campaign"
        subtitle="Group your posts around one goal. The Strategy Agent proposes themes and drafts."
        icon={<Megaphone />}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onStart({
            name,
            objective,
            audience_message: audience,
            channels: brand ? [brand.primary_platform] : ['instagram'],
          })
        }}
      >
        <FormGrid>
          <Field label="Campaign name">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Summer collection launch"
            />
          </Field>
          <Field label="Campaign objective">
            <Select
              value={objective}
              onChange={(e) => setObjective(e.target.value as CampaignWizardValues['objective'])}
            >
              {CAMPAIGN_OBJECTIVES.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </Select>
          </Field>
        </FormGrid>
        <Field label="Audience and key message">
          <Textarea
            value={audience}
            onChange={(e) => setAudience(e.target.value)}
            placeholder="Who is this for, and what should they remember?"
          />
        </Field>
        <Button type="submit">
          Continue to outline <Arrow />
        </Button>
      </form>
    </Card>
  )
}

export function CampaignsPage() {
  const campaigns = useCampaigns()
  // /campaigns?new=1 (the "New campaign" button on Activity logs) opens the form.
  const [params, setParams] = useSearchParams()
  const [wizard, setWizard] = useState<{ open: boolean; prefill?: Partial<CampaignWizardValues> }>({
    open: params.get('new') === '1',
  })

  return (
    <>
      <PageHeader
        title="AI create"
        icon={<Sparkles />}
        action={
          // With no campaigns yet, the form below is the one way in.
          campaigns.data?.length ? (
            <Button onClick={() => setWizard({ open: true })}>
              <Plus aria-hidden />
              New campaign
            </Button>
          ) : undefined
        }
      />
      <CreateTabs />

      {campaigns.isPending ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 min-[1100px]:grid-cols-3 min-[1500px]:grid-cols-4">
          {[0, 1, 2].map((i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : campaigns.error ? (
        <ErrorState error={campaigns.error} onRetry={() => void campaigns.refetch()} />
      ) : !campaigns.data.length ? (
        <BriefBuilder onStart={(prefill) => setWizard({ open: true, prefill })} />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 min-[1100px]:grid-cols-3 min-[1500px]:grid-cols-4">
          {campaigns.data.map((c) => (
            <CampaignCard key={c.id} c={c} />
          ))}
        </div>
      )}

      <CampaignWizard
        open={wizard.open}
        prefill={wizard.prefill}
        onOpenChange={(open) => {
          setWizard((w) => ({ ...w, open }))
          if (!open && params.has('new')) setParams({}, { replace: true })
        }}
      />
    </>
  )
}
