import { Inject, Injectable } from "@nestjs/common";
import {
  AUDIO_TRANSCRIPTION_PORT,
  type AudioTranscriptionPort,
  type AudioTranscriptionResult,
} from "../ports/audio-transcription.port";

@Injectable()
export class TranscribeAudioUseCase {
  constructor(
    @Inject(AUDIO_TRANSCRIPTION_PORT)
    private readonly transcription: AudioTranscriptionPort
  ) {}

  async execute(params: {
    bytes: Uint8Array;
    inputLang?: string;
    contentType?: string;
  }): Promise<AudioTranscriptionResult> {
    return this.transcription.transcribe(params);
  }
}

