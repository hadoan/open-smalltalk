export interface AudioTranscriptionResult {
  text: string;
  language?: string;
  durationInSeconds?: number;
}

export interface AudioTranscriptionPort {
  transcribe(params: {
    bytes: Uint8Array;
    inputLang?: string;
    contentType?: string;
  }): Promise<AudioTranscriptionResult>;
}

export const AUDIO_TRANSCRIPTION_PORT = "ai-copilot/audio-transcription";

