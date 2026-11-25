import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicPlayer } from '../../auth/types/auth.types';
import { ResearcherPage } from './ResearcherPage';
import { studyService } from '../study.service';

const researcher: PublicPlayer = {
  id: 'admin-1', displayName: 'Researcher', avatar: 'tophat', role: 'ADMIN', isClaimed: true,
  username: 'researcher', participantCode: null, yearGroup: null,
};

const playerContext = vi.hoisted(() => ({
  player: null as PublicPlayer | null, isRestoring: false, setPlayer: vi.fn(), signOut: vi.fn(),
}));
vi.mock('../../auth/PlayerContext', () => ({ usePlayer: () => playerContext }));

describe('the researcher page', () => {
  beforeEach(() => {
    playerContext.player = researcher;
    vi.spyOn(studyService, 'overview').mockResolvedValue({ participants: [], groups: [] });
    // The test DOM has no object URLs.
    URL.createObjectURL = vi.fn(() => 'blob:study-data');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => vi.restoreAllMocks());

  it('downloads all study data as one ZIP', async () => {
    const exportData = vi.spyOn(studyService, 'exportData').mockResolvedValue({
      blob: new Blob(['zip'], { type: 'application/zip' }), fileName: 'mathopoly-study-data-20261125-0300.zip',
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<MemoryRouter><ResearcherPage /></MemoryRouter>);

    fireEvent.click(screen.getByRole('button', { name: 'Download study data' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('mathopoly-study-data-20261125-0300.zip'));
    expect(exportData).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('shows the server’s reason when the download is refused', async () => {
    vi.spyOn(studyService, 'exportData').mockRejectedValue(new Error('Researchers only'));
    render(<MemoryRouter><ResearcherPage /></MemoryRouter>);

    fireEvent.click(screen.getByRole('button', { name: 'Download study data' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Researchers only'));
  });
});
