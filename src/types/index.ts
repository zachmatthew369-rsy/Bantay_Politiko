export type PoliticianRoleCategory =
  | 'President'
  | 'Senator'
  | 'Congressman'
  | 'Governor'
  | 'Mayor'
  | 'Councilor'
  | 'Brgy Official';

export interface PoliticianContactInfo {
  officeAddress?: string;
  phone?: string;
  email?: string;
  website?: string;
}

export interface Politician {
  id: string;
  roleCategory: PoliticianRoleCategory;
  name: string;
  honorific: string;
  position: string;
  jurisdiction: string;
  region: string;
  district?: string | null;
  partyList?: string | null;
  politicalAffiliation: string;
  currentTerm: string;
  isVerified: boolean;
  avatarUrl: string;
  salnNetWorth: string;
  salnYear: number;
  publicOfficeHistory: string[];
  committees?: string[];
  contactInfo?: PoliticianContactInfo;
  sourceName?: string;
  sourceUrl?: string;
  lastVerifiedDate?: string;
  sentiment: {
    corruptVotes: number;
    notCorruptVotes: number;
    undecidedVotes?: number;
    supportivePercent: number;
    concernedPercent: number;
    undecidedPercent: number;
    totalResponses: number;
    lastUpdated: string;
    history?: {
      timestamp: string;
      supportivePercent: number;
      concernedPercent: number;
      undecidedPercent: number;
      totalResponses: number;
    }[];
  };
  verifiedRecords: {
    coaAuditFindings: number;
    ombudsmanCases: number;
    clearedCases: number;
    ongoingInquiries: number;
  };
  biography: string;
  achievements?: string[];
  pendingInquiriesList?: {
    id: string;
    title: string;
    agency: string;
    status: string;
    date: string;
  }[];
}

export interface ProvinceMapData {
  id: string;
  name: string;
  islandGroup: 'Luzon' | 'Visayas' | 'Mindanao';
  region: string;
  coords: { x: number; y: number }; // normalized for SVG/archipelago placement
}
