export type ExperienceList = 'bookings' | 'saved';
export type ExperienceStatus = 'pending_payment' | 'confirmed' | 'completed' | 'cancelled' | 'refunded';

export type ExperienceEntry = {
  id: string;
  createdAt: string;
  experience: { title: string; slug: string; city: string; merchant: string } | null;
  booking: {
    status: ExperienceStatus;
    date: string | null;
    quantity: number;
    totalAmount: number;
    currency: string;
  } | null;
};

export type ExperiencePage = {
  actorId: string;
  items: ExperienceEntry[];
  nextCursor: string | null;
};
