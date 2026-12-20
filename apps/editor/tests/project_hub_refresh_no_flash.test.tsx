// @vitest-environment jsdom
// apps/editor/tests/project_hub_refresh_no_flash.test.tsx
// Thẻ backlog "Hub nháy khi làm mới danh sách": chỉ lần nạp đầu hiện "Loading projects...";
// làm mới sau Duplicate giữ nguyên lưới thẻ và không đọc lại blob ảnh bìa.
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import type { ProjectSummary } from '../src/core/contracts/repository';
import { ProjectHubView } from '../src/components/hub/ProjectHubView';
import {
  chooseCardMenuItem,
  createFakeHubRepository,
  makeHubProject,
  stubObjectUrls,
} from './hubTestHelpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ProjectHubView: refreshing the list does not flash', () => {
  it('HUB-REFRESH-01: keeps the grid and cover while the list refreshes after Duplicate', async () => {
    const { revokeObjectURL } = stubObjectUrls();
    const repo = createFakeHubRepository([makeHubProject({ id: 'proj-alpha', title: 'Alpha' })], {
      'proj-alpha': 'bg_title',
    });
    vi.mocked(repo.getAssetBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    render(<ProjectHubView repository={repo} onOpenProject={vi.fn()} />);

    await screen.findByText('Alpha');
    await waitFor(() => expect(repo.getAssetBlob).toHaveBeenCalledTimes(1));

    // Lần làm mới sau Duplicate treo lại để quan sát trạng thái giữa chừng.
    let finishRefresh: (list: ProjectSummary[]) => void = () => undefined;
    vi.mocked(repo.listProjects).mockReturnValueOnce(
      new Promise<ProjectSummary[]>(resolve => {
        finishRefresh = resolve;
      }),
    );

    chooseCardMenuItem('Alpha', 'Duplicate Project');
    await waitFor(() => expect(repo.duplicateProject).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(repo.listProjects).toHaveBeenCalledTimes(2));

    expect(screen.queryByText('Loading projects...')).not.toBeInTheDocument();
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    expect(screen.getByTestId('projects-grid')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();

    finishRefresh([]);
    await waitFor(() => expect(screen.queryByText('Alpha')).not.toBeInTheDocument());

    // Ảnh bìa không bị đọc lại trong lúc làm mới; chỉ thu hồi khi thẻ biến mất.
    expect(repo.getAssetBlob).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it('HUB-REFRESH-02: the first load still shows "Loading projects..."', () => {
    const repo = createFakeHubRepository([]);
    vi.mocked(repo.listProjects).mockReturnValue(new Promise(() => {}));
    render(<ProjectHubView repository={repo} onOpenProject={vi.fn()} />);

    expect(screen.getByText('Loading projects...')).toBeInTheDocument();
  });
});
