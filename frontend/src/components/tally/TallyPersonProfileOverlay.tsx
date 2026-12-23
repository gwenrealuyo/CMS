"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import PersonProfile from "@/src/components/people/PersonProfile";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import ModalOverlay from "@/src/components/ui/ModalOverlay";
import { peopleApi } from "@/src/lib/api";
import { TABLE_ENTITY_LINK_CLASS } from "@/src/lib/tableEntityLink";
import { Person } from "@/src/types/person";

export const TALLY_PROFILE_ACCESS_MESSAGE =
  "You can see this name, but you do not have access to open their full profile.";

function profileErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("response" in error)) {
    return undefined;
  }
  return (error as { response?: { status?: number } }).response?.status;
}

function tallyProfileLoadErrorMessage(error: unknown): string {
  const status = profileErrorStatus(error);
  if (status === 403 || status === 404) {
    return TALLY_PROFILE_ACCESS_MESSAGE;
  }
  return "Failed to load this person's profile.";
}

export function TallyPersonName({
  name,
  personId,
  onOpen,
}: {
  name: string;
  personId?: number | string | null;
  onOpen: (personId: number | string) => void;
}) {
  if (personId == null || personId === "") {
    return (
      <p className="min-w-0 break-words text-sm font-medium text-gray-900">
        {name}
      </p>
    );
  }

  return (
    <button
      type="button"
      className={`${TABLE_ENTITY_LINK_CLASS} min-w-0 break-words`}
      title="View profile"
      onClick={() => onOpen(personId)}
    >
      {name}
    </button>
  );
}

export function useTallyPersonProfile(drilldownOpen: boolean) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [profilePerson, setProfilePerson] = useState<Person | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const closeProfile = useCallback(() => {
    requestSeqRef.current += 1;
    setProfileOpen(false);
    setProfilePerson(null);
    setProfileLoading(false);
  }, []);

  const openPersonProfile = useCallback(async (personId: number | string) => {
    const requestSeq = ++requestSeqRef.current;
    setProfileError(null);
    setProfileLoading(true);
    setProfileOpen(true);
    setProfilePerson(null);
    try {
      const response = await peopleApi.getById(String(personId));
      if (requestSeq !== requestSeqRef.current) {
        return;
      }
      if (response.data.can_view_profile === false) {
        setProfileOpen(false);
        setProfilePerson(null);
        setProfileError(TALLY_PROFILE_ACCESS_MESSAGE);
        return;
      }
      setProfilePerson(response.data);
    } catch (error) {
      if (requestSeq !== requestSeqRef.current) {
        return;
      }
      setProfileOpen(false);
      setProfilePerson(null);
      setProfileError(tallyProfileLoadErrorMessage(error));
    } finally {
      if (requestSeq === requestSeqRef.current) {
        setProfileLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!drilldownOpen) {
      closeProfile();
      setProfileError(null);
    }
  }, [closeProfile, drilldownOpen]);

  return {
    openPersonProfile,
    closeProfile,
    profileError,
    profileOpen,
    profilePerson,
    profileLoading,
  };
}

export default function TallyPersonProfileOverlay({
  isOpen,
  person,
  loading,
  onClose,
  onViewPerson,
}: {
  isOpen: boolean;
  person: Person | null;
  loading: boolean;
  onClose: () => void;
  onViewPerson: (personId: string) => void;
}) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onClose={onClose}
      zIndex={80}
      className="p-0 sm:p-4"
      panelClassName="relative flex h-[100dvh] max-h-[100dvh] w-full max-w-3xl flex-col sm:h-[95vh] sm:max-h-[95vh]"
    >
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-white shadow-xl sm:rounded-lg">
        {loading || !person ? (
          <div className="p-8">
            <LoadingSpinner />
          </div>
        ) : (
          <PersonProfile
            person={person}
            onEdit={() => {}}
            onDelete={() => {}}
            onAddTimeline={() => {}}
            onClose={onClose}
            hideEditButton
            hideDeleteButton
            onViewPerson={onViewPerson}
          />
        )}
      </div>
    </ModalOverlay>
  );
}
