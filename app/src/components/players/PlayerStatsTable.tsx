"use client";

import { PropsWithChildren, useTransition } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  Boss,
  ComputedMetric,
  Metric,
  MetricProps,
  MetricType,
  PlayerBuild,
  PlayerBuildProps,
  PlayerDetailsResponse,
  PlayerResponse,
  PlayerType,
  PlayerTypeProps,
  Skill,
  SnapshotResponse,
  getLevel,
} from "@wise-old-man/utils";
import { formatDatetime, timeago } from "~/utils/dates";
import { getBuildHiddenMetrics } from "~/utils/metrics";
import { Label } from "../Label";
import { Button } from "../Button";
import { Checkbox } from "../Checkbox";
import { DataTable } from "../DataTable";
import { MetricIconSmall } from "../Icon";
import { FormattedNumber } from "../FormattedNumber";
import { TableSortButton, TableTitle } from "../Table";
import { Tooltip, TooltipContent, TooltipTrigger } from "../Tooltip";
import {
  Combobox,
  ComboboxButton,
  ComboboxContent,
  ComboboxItem,
  ComboboxItemGroup,
  ComboboxItemsContainer,
} from "../Combobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../Dropdown";

import TableCogIcon from "~/assets/table_cog.svg";

type SkillValue = SnapshotResponse["data"]["skills"][Skill];
type BossValue = SnapshotResponse["data"]["bosses"][Boss];
type ActivityValue = SnapshotResponse["data"]["activities"][Activity];

// Unranked metrics are stored as -1 but displayed as "---" (or "<minimum").
// Returning undefined for them, together with `sortUndefined: 1`, keeps them
// at the end of the table in both sort directions instead of sorting as -1.
const rankedValue = (value: number): number | undefined => (value === -1 ? undefined : value);

interface PlayerStatsTableProps {
  player: PlayerDetailsResponse;
  metricType: MetricType;
  showVirtualLevels: boolean;
}

export function PlayerStatsTable(props: PlayerStatsTableProps) {
  const { player, metricType, showVirtualLevels } = props;

  const router = useRouter();
  const searchParams = useSearchParams();

  function handleMetricTypeChanged(metricType: MetricType) {
    const nextParams = new URLSearchParams(searchParams);

    nextParams.delete("levels");

    if (metricType === MetricType.SKILL) {
      nextParams.set("view", "skills");
    } else if (metricType === MetricType.BOSS) {
      nextParams.set("view", "bosses");
    } else if (metricType === MetricType.ACTIVITY) {
      nextParams.set("view", "activities");
    } else {
      nextParams.delete("view");
    }

    router.replace(`/players/${player.username}?${nextParams.toString()}`, { scroll: false });
  }

  function handleShowVirtualLevelsChanged(value: boolean) {
    const nextParams = new URLSearchParams(searchParams);

    if (value === true) {
      nextParams.set("levels", "virtual");
    } else {
      nextParams.delete("levels");
    }

    router.replace(`/players/${player.username}?${nextParams.toString()}`, { scroll: false });
  }

  const tableHeaderElement = (
    <div>
      <h3 className="text-h3 font-medium text-white">Current stats</h3>
      <p className="text-body text-gray-200">
        Last changed
        {player.lastChangedAt ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span> {timeago.format(player.lastChangedAt)}</span>
            </TooltipTrigger>
            <TooltipContent>{formatDatetime(player.lastChangedAt)}</TooltipContent>
          </Tooltip>
        ) : (
          <span>: unknown</span>
        )}
      </p>
    </div>
  );

  if (metricType === MetricType.BOSS) {
    return (
      <PlayerBossesTable player={player}>
        <div className="w-full @container">
          <div className="flex flex-col justify-between gap-y-5 @md:flex-row @md:items-center">
            {tableHeaderElement}
            <div className="flex items-center gap-x-3 @md:w-48">
              <MetricTypeSelect metricType={metricType} onMetricTypeSelected={handleMetricTypeChanged} />
            </div>
          </div>
        </div>
      </PlayerBossesTable>
    );
  }

  if (metricType === MetricType.ACTIVITY) {
    return (
      <PlayerActivitiesTable player={player}>
        <div className="w-full @container">
          <div className="flex flex-col justify-between gap-y-5 @md:flex-row @md:items-center">
            {tableHeaderElement}
            <div className="flex items-center gap-x-3 @md:w-48">
              <MetricTypeSelect metricType={metricType} onMetricTypeSelected={handleMetricTypeChanged} />
            </div>
          </div>
        </div>
      </PlayerActivitiesTable>
    );
  }

  return (
    <PlayerSkillsTable player={player} showVirtualLevels={showVirtualLevels}>
      <div className="w-full @container">
        <div className="flex flex-col justify-between gap-y-5 @md:flex-row @md:items-center">
          {tableHeaderElement}
          <div className="flex items-center gap-x-3 @md:w-48">
            <MetricTypeSelect metricType={metricType} onMetricTypeSelected={handleMetricTypeChanged} />
            <TableOptionsMenu
              showVirtualLevels={showVirtualLevels}
              onVirtualLevelsToggle={handleShowVirtualLevelsChanged}
            />
          </div>
        </div>
      </div>
    </PlayerSkillsTable>
  );
}

function getVirtualTotalLevel(skills: Record<Skill, SkillValue>): number {
  let totalLevel = 0;
  for (const [_, value] of Object.entries(skills)) {
    if (value.metric === Skill.OVERALL) continue;

    totalLevel += getLevel(value.experience, true);
  }

  return totalLevel;
}

function PlayerSkillsTable(
  props: PropsWithChildren<{ player: PlayerDetailsResponse; showVirtualLevels: boolean }>,
) {
  const { children, player, showVirtualLevels } = props;

  if (!player.latestSnapshot) {
    throw new Error("Player does not have a valid snapshot.");
  }

  const skillValues = Object.values(player.latestSnapshot.data.skills)
    .filter((s) => s.metric in MetricProps)
    .map((v) =>
      showVirtualLevels && v.metric === Skill.OVERALL
        ? { ...v, level: getVirtualTotalLevel(player.latestSnapshot!.data.skills) }
        : v,
    );

  const rows = [
    {
      metric: Metric.EHP as Skill,
      experience: -1,
      level: -1,
      ehp: player.latestSnapshot.data.computed.ehp.value,
      rank: player.latestSnapshot.data.computed.ehp.rank,
    },
    ...skillValues,
  ];

  const columns = getSkillColumnDefinitions(player, showVirtualLevels);

  // Filter out skills based on player build
  const hiddenMetrics = getBuildHiddenMetrics(player.build);
  const filteredRows = rows.filter((row) => !hiddenMetrics.includes(row.metric));

  return (
    <DataTable columns={columns} data={filteredRows} headerSlot={<TableTitle>{children}</TableTitle>} />
  );
}

function getSkillColumnDefinitions(
  player: PlayerResponse,
  showVirtualLevels: boolean,
): ColumnDef<SkillValue>[] {
  const hasSpecialEhp =
    player.type !== PlayerType.REGULAR || ["f2p", "f2p_lvl3", "lvl3"].includes(player.build);

  return [
    {
      accessorKey: "skill",
      header: ({ column }) => {
        return <TableSortButton column={column}>Skill</TableSortButton>;
      },
      cell: ({ row }) => {
        return (
          <div className="flex items-center gap-x-2">
            <MetricIconSmall metric={row.original.metric} />
            {MetricProps[row.original.metric].name}
            {(row.original.metric as Metric) === Metric.EHP && hasSpecialEhp && (
              <Tooltip>
                <TooltipTrigger>
                  <span>(Special)</span>
                </TooltipTrigger>
                <TooltipContent>{getSpecialEHPRatesLabel(player)}</TooltipContent>
              </Tooltip>
            )}
          </div>
        );
      },
      sortingFn: (rowA, rowB) => {
        return rowA.original.metric.localeCompare(rowB.original.metric);
      },
    },
    {
      id: "level",
      accessorFn: (row) => rankedValue(row.level),
      sortUndefined: 1,
      header: ({ column }) => {
        return <TableSortButton column={column}>Level</TableSortButton>;
      },
      cell: ({ row }) => {
        if ((row.original.metric as Metric) === Metric.EHP) return null;

        if (row.original.experience === -1) {
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        if (showVirtualLevels && row.original.metric !== Metric.OVERALL) {
          return getLevel(row.original.experience, true);
        }

        return row.original.level;
      },
    },
    {
      id: "experience",
      accessorFn: (row) => rankedValue(row.experience),
      sortUndefined: 1,
      header: ({ column }) => {
        return <TableSortButton column={column}>Experience</TableSortButton>;
      },
      cell: ({ row }) => {
        if ((row.original.metric as Metric) === Metric.EHP) return null;

        if (row.original.experience === -1) {
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        return <FormattedNumber value={row.original.experience} />;
      },
    },
    {
      id: "rank",
      accessorFn: (row) => rankedValue(row.rank),
      sortUndefined: 1,
      header: ({ column }) => {
        return <TableSortButton column={column}>Rank</TableSortButton>;
      },
      cell: ({ row }) => {
        if (
          (row.original.experience === -1 || row.original.rank === -1) &&
          (row.original.metric as Metric) !== Metric.EHP
        ) {
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-gray-300">---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        return <FormattedNumber value={row.original.rank} />;
      },
    },
    {
      accessorKey: "ehp",
      header: ({ column }) => {
        return <TableSortButton column={column}>EHP</TableSortButton>;
      },
      cell: ({ row }) => {
        if (
          (row.original.experience === -1 && (row.original.metric as Metric) !== Metric.EHP) ||
          row.original.ehp === undefined
        ) {
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span>---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        return row.original.ehp.toFixed(2);
      },
    },
  ];
}

function PlayerBossesTable(props: PropsWithChildren<{ player: PlayerDetailsResponse }>) {
  const { children, player } = props;

  if (!player.latestSnapshot) {
    throw new Error("Player does not have a valid snapshot.");
  }

  const rows = [
    {
      metric: Metric.EHB as Boss,
      kills: -1,
      ehb: player.latestSnapshot.data.computed.ehb.value,
      rank: player.latestSnapshot.data.computed.ehb.rank,
    },
    ...Object.values(player.latestSnapshot.data.bosses).filter((s) => s.metric in MetricProps),
  ];

  const columns = getBossColumnDefinitions(player);

  return <DataTable columns={columns} data={rows} headerSlot={<TableTitle>{children}</TableTitle>} />;
}

function getBossColumnDefinitions(player: PlayerResponse): ColumnDef<BossValue>[] {
  return [
    {
      accessorKey: "boss",
      header: ({ column }) => {
        return <TableSortButton column={column}>Boss</TableSortButton>;
      },
      cell: ({ row }) => {
        const isSpecialEHB = player.type !== PlayerType.REGULAR;

        return (
          <div className="flex items-center gap-x-2">
            <MetricIconSmall metric={row.original.metric} />
            {MetricProps[row.original.metric].name}
            {(row.original.metric as Metric) === Metric.EHB && isSpecialEHB && (
              <Tooltip>
                <TooltipTrigger>
                  <span>(Special)</span>
                </TooltipTrigger>
                <TooltipContent>{PlayerTypeProps[player.type].name}</TooltipContent>
              </Tooltip>
            )}
          </div>
        );
      },
      sortingFn: (rowA, rowB) => {
        return rowA.original.metric.localeCompare(rowB.original.metric);
      },
    },
    {
      id: "kills",
      accessorFn: (row) => rankedValue(row.kills),
      sortUndefined: 1,
      header: ({ column }) => {
        return <TableSortButton column={column}>Kills</TableSortButton>;
      },
      cell: ({ row }) => {
        if ((row.original.metric as Metric) === Metric.EHB) return null;

        if (row.original.kills === -1) {
          const minimum = MetricProps[row.original.metric].minimumValue;

          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-gray-300">---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        return <FormattedNumber value={row.original.kills} />;
      },
    },
    {
      id: "rank",
      accessorFn: (row) => rankedValue(row.rank),
      sortUndefined: 1,
      header: ({ column }) => {
        return <TableSortButton column={column}>Rank</TableSortButton>;
      },
      cell: ({ row }) => {
        if (
          (row.original.kills === -1 || row.original.rank === -1) &&
          (row.original.metric as Metric) !== Metric.EHB
        ) {
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-gray-300">---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        return <FormattedNumber value={row.original.rank} />;
      },
    },
    {
      accessorKey: "ehb",
      header: ({ column }) => {
        return <TableSortButton column={column}>EHB</TableSortButton>;
      },
      cell: ({ row }) => {
        if (
          (row.original.kills === -1 && (row.original.metric as Metric) !== Metric.EHB) ||
          row.original.ehb === undefined
        ) {
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-gray-300">---</span>
              </TooltipTrigger>
              <TooltipContent>
                This player is unranked in {MetricProps[row.original.metric].name}.
              </TooltipContent>
            </Tooltip>
          );
        }

        return row.original.ehb.toFixed(2);
      },
    },
  ];
}

function PlayerActivitiesTable(props: PropsWithChildren<{ player: PlayerDetailsResponse }>) {
  const { children, player } = props;

  if (!player.latestSnapshot) {
    throw new Error("Player does not have a valid snapshot.");
  }

  const rows = Object.values(player.latestSnapshot.data.activities).filter(
    (s) => s.metric in MetricProps,
  );

  return (
    <DataTable
      columns={ACTIVITY_COLUMN_DEFINITIONS}
      data={rows}
      headerSlot={<TableTitle>{children}</TableTitle>}
    />
  );
}

const ACTIVITY_COLUMN_DEFINITIONS: ColumnDef<ActivityValue>[] = [
  {
    accessorKey: "activity",
    header: ({ column }) => {
      return <TableSortButton column={column}>Activity</TableSortButton>;
    },
    cell: ({ row }) => {
      return (
        <div className="flex items-center gap-x-2">
          <MetricIconSmall metric={row.original.metric} />
          {MetricProps[row.original.metric].name}
        </div>
      );
    },
    sortingFn: (rowA, rowB) => {
      return rowA.original.metric.localeCompare(rowB.original.metric);
    },
  },
  {
    id: "score",
    accessorFn: (row) => rankedValue(row.score),
    sortUndefined: 1,
    header: ({ column }) => {
      return <TableSortButton column={column}>Score</TableSortButton>;
    },
    cell: ({ row }) => {
      if (row.original.score === -1) {
        const minimum = MetricProps[row.original.metric].minimumValue;

        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>&lt; {minimum}</span>
            </TooltipTrigger>
            <TooltipContent>
              This player is unranked in {MetricProps[row.original.metric].name}. The Hiscores only start
              tracking at {minimum} score.
            </TooltipContent>
          </Tooltip>
        );
      }

      return <FormattedNumber value={row.original.score} />;
    },
  },
  {
    id: "rank",
    accessorFn: (row) => rankedValue(row.rank),
    sortUndefined: 1,
    header: ({ column }) => {
      return <TableSortButton column={column}>Rank</TableSortButton>;
    },
    cell: ({ row }) => {
      if (row.original.score === -1 || row.original.rank === -1) {
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-gray-300">---</span>
            </TooltipTrigger>
            <TooltipContent>
              This player is unranked in {MetricProps[row.original.metric].name}.
            </TooltipContent>
          </Tooltip>
        );
      }

      return <FormattedNumber value={row.original.rank} />;
    },
  },
];

interface MetricTypeSelectProps {
  metricType: MetricType;
  onMetricTypeSelected: (metricType: MetricType) => void;
}

function MetricTypeSelect(props: MetricTypeSelectProps) {
  const { metricType, onMetricTypeSelected } = props;

  const [isTransitioning, startTransition] = useTransition();

  return (
    <Combobox
      value={metricType}
      onValueChanged={(val) => {
        startTransition(() => {
          if (val === undefined) {
            onMetricTypeSelected(MetricType.SKILL);
          } else if (val === "skill" || val === "boss" || val === "activity") {
            onMetricTypeSelected(val as MetricType);
          }
        });
      }}
    >
      <ComboboxButton className="w-full" isPending={isTransitioning}>
        <div className="flex items-center gap-x-2">
          {metricType === MetricType.SKILL && "Skills"}
          {metricType === MetricType.BOSS && "Bosses"}
          {metricType === MetricType.ACTIVITY && "Activities"}
        </div>
      </ComboboxButton>
      <ComboboxContent align="end">
        <ComboboxItemsContainer>
          <ComboboxItemGroup>
            <ComboboxItem value="skill">Skills</ComboboxItem>
            <ComboboxItem value="boss">Bosses</ComboboxItem>
            <ComboboxItem value="activity">Activities</ComboboxItem>
          </ComboboxItemGroup>
        </ComboboxItemsContainer>
      </ComboboxContent>
    </Combobox>
  );
}

interface TableOptionsMenuProps {
  showVirtualLevels: boolean;
  onVirtualLevelsToggle: (value: boolean) => void;
}

function TableOptionsMenu(props: TableOptionsMenuProps) {
  const { showVirtualLevels, onVirtualLevelsToggle } = props;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button iconButton className="relative" aria-label="Open table options">
          <TableCogIcon className="h-5 w-5 text-gray-200" />
          {showVirtualLevels && (
            <div className="absolute -right-px -top-px h-2 w-2 rounded-full bg-blue-500" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Options</DropdownMenuLabel>
        <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="focus:bg-transparent">
          <Checkbox
            id="virtual_levels"
            checked={showVirtualLevels}
            onCheckedChange={(val) => onVirtualLevelsToggle(Boolean(val))}
          />
          <Label htmlFor="virtual_levels" className="ml-2 block w-full">
            Show virtual levels
          </Label>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function getSpecialEHPRatesLabel(player: PlayerResponse) {
  if (player.type === PlayerType.REGULAR) {
    return PlayerBuildProps[player.build].name;
  }

  if (player.build === PlayerBuild.MAIN) {
    return PlayerTypeProps[player.type].name;
  }

  return `${PlayerTypeProps[player.type].name}  ·  ${PlayerBuildProps[player.build].name}`;
}
