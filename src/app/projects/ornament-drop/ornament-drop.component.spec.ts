import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { OrnamentDropComponent } from './ornament-drop.component';

describe('OrnamentDropComponent', () => {
  let component: OrnamentDropComponent;
  let fixture: ComponentFixture<OrnamentDropComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OrnamentDropComponent],
      providers: [provideRouter([])],
    })
    .compileComponents();

    fixture = TestBed.createComponent(OrnamentDropComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});